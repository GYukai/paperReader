from __future__ import annotations

from typing import Optional
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..clustering import auto_k, kmeans, pca_reduce
from ..database import get_db
from ..embeddings import cosine_similarity, deserialize_embedding, is_embedding_enabled
from ..jobs import enqueue_embedding_jobs
from ..models import Collection, GraphNodePosition, Paper
from ..schemas import ClusterRequest, GraphRequest, UpdateGraphManualYRequest
from ..semantic_cache import cache_get, cache_set, clear_semantic_cache
from ..semantic_ops import (
    build_embedding_layout,
    build_graph_response,
    collect_consistent_embeddings,
    graph_scope_collection_id,
    graph_scope_query,
    load_graph_manual_y_map,
    normalize_similarity_scores,
    paper_time_value,
    shortlist_papers_for_graph,
    similarity_payload,
)
from ..serializers import paper_summary_dict

router = APIRouter()


@router.get("/api/papers/{paper_id}/similar")
async def similar_papers(paper_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Paper not found")

    others = db.query(Paper).filter(Paper.id != paper_id).all()
    if not others:
        return []

    cache_key = f"similar:{paper_id}"
    cached = cache_get(db, cache_key)
    if cached is not None:
        return {"items": cached, "pending_embeddings": 0}

    if not is_embedding_enabled():
        raise HTTPException(
            status_code=400,
            detail="Embeddings are not configured. Set OPENROUTER_API_KEY to enable semantic similarity.",
        )
    queued_jobs = enqueue_embedding_jobs(db, [p, *others])

    base_vec = deserialize_embedding(p.abstract_embedding)
    if not base_vec:
        return {"items": [], "pending_embeddings": len(queued_jobs)}

    scored = []
    for other in others:
        other_vec = deserialize_embedding(other.abstract_embedding)
        if not other_vec:
            continue
        scored.append((cosine_similarity(base_vec, other_vec), other))

    scored.sort(key=lambda item: item[0], reverse=True)
    positive = [(score, other) for score, other in scored if score > 0]
    normalized_scores = normalize_similarity_scores([score for score, _ in positive])
    items = [
        {**paper_summary_dict(other), **similarity_payload(score, normalized_similarity)}
        for normalized_similarity, (score, other) in zip(normalized_scores, positive)
    ]
    return {"items": cache_set(db, cache_key, items), "pending_embeddings": len(queued_jobs)}


@router.get("/api/papers/{paper_id}/graph")
async def graph_papers(
    paper_id: int,
    collection_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
):
    papers = graph_scope_query(db, collection_id).order_by(Paper.id).all()
    selected = next((paper for paper in papers if paper.id == paper_id), None)
    if not selected:
        raise HTTPException(status_code=404, detail="Paper not found")
    manual_y_map = load_graph_manual_y_map(db, [paper.id for paper in papers], collection_id)
    if len(papers) == 1:
        only = {
            **paper_summary_dict(selected),
            "time_ordinal": paper_time_value(selected),
            "embedding_x": 0.0,
            "embedding_y": 0.0,
            "manual_y": round(manual_y_map.get(selected.id), 4) if selected.id in manual_y_map else None,
        }
        return {"nodes": [only], "similarity_matrix": {}, "relation_links": [], "collection_id": collection_id}

    scope_id = graph_scope_collection_id(collection_id)
    cache_key = f"graph:paper:{paper_id}:scope:{scope_id}"
    cached = cache_get(db, cache_key)
    if cached is not None:
        return cached

    if not is_embedding_enabled():
        raise HTTPException(
            status_code=400,
            detail="Embeddings are not configured. Set OPENROUTER_API_KEY to enable the graph view.",
        )
    queued_jobs = enqueue_embedding_jobs(db, papers)

    layout_map = build_embedding_layout(papers)
    graph_papers_subset = shortlist_papers_for_graph(papers, paper_id)
    graph_data = build_graph_response(graph_papers_subset, layout_map, manual_y_map, collection_id)
    graph_data["pending_embeddings"] = len(queued_jobs)
    return cache_set(db, cache_key, graph_data)


@router.post("/api/graph")
async def graph_subset(req: GraphRequest, db: Session = Depends(get_db)):
    if not req.paper_ids:
        raise HTTPException(status_code=400, detail="No papers selected for graph")
    subset_papers = graph_scope_query(db, req.collection_id).filter(Paper.id.in_(req.paper_ids)).all()
    if not subset_papers:
        raise HTTPException(status_code=404, detail="No papers found")
    scope_id = graph_scope_collection_id(req.collection_id)
    cache_key = f"graph:subset:{scope_id}:{tuple(sorted(req.paper_ids))}"
    cached = cache_get(db, cache_key)
    if cached is not None:
        return cached

    all_papers = graph_scope_query(db, req.collection_id).order_by(Paper.id).all()
    if not is_embedding_enabled():
        raise HTTPException(
            status_code=400,
            detail="Embeddings are not configured. Set OPENROUTER_API_KEY to enable the graph view.",
        )
    queued_jobs = enqueue_embedding_jobs(db, all_papers)
    subset_ids = {paper.id for paper in subset_papers}
    subset_papers = [paper for paper in all_papers if paper.id in subset_ids]
    layout_map = build_embedding_layout(all_papers)
    manual_y_map = load_graph_manual_y_map(db, [paper.id for paper in subset_papers], req.collection_id)
    graph_data = build_graph_response(subset_papers, layout_map, manual_y_map, req.collection_id)
    graph_data["pending_embeddings"] = len(queued_jobs)
    return cache_set(db, cache_key, graph_data)


@router.patch("/api/graph/manual-y")
def update_graph_manual_y(req: UpdateGraphManualYRequest, db: Session = Depends(get_db)):
    paper = db.query(Paper).filter(Paper.id == req.paper_id).first()
    if not paper:
        raise HTTPException(status_code=404, detail="Paper not found")

    if req.collection_id is not None:
        collection = db.query(Collection).filter(Collection.id == req.collection_id).first()
        if not collection:
            raise HTTPException(status_code=404, detail="Collection not found")
        if collection not in paper.collections:
            raise HTTPException(status_code=400, detail="Paper is not part of the selected collection")

    scope_id = graph_scope_collection_id(req.collection_id)
    entry = db.query(GraphNodePosition).filter(
        GraphNodePosition.paper_id == req.paper_id,
        GraphNodePosition.collection_id == scope_id,
    ).first()

    if req.manual_y is None:
        if entry is not None:
            db.delete(entry)
    else:
        if entry is None:
            entry = GraphNodePosition(
                paper_id=req.paper_id,
                collection_id=scope_id,
            )
        entry.manual_y = float(req.manual_y)
        entry.updated_at = datetime.utcnow()
        db.add(entry)

    db.commit()
    clear_semantic_cache(db)
    return {
        "ok": True,
        "paper_id": req.paper_id,
        "collection_id": req.collection_id,
        "manual_y": req.manual_y,
    }


@router.post("/api/cluster")
async def cluster_papers(req: ClusterRequest, db: Session = Depends(get_db)):
    if req.paper_ids:
        papers = db.query(Paper).filter(Paper.id.in_(req.paper_ids)).all()
    else:
        papers = db.query(Paper).order_by(Paper.id).all()
    if not papers:
        raise HTTPException(status_code=404, detail="No papers found")

    cache_key = f"cluster:{tuple(sorted(req.paper_ids)) if req.paper_ids else 'all'}:{req.k}"
    cached = cache_get(db, cache_key)
    if cached is not None:
        return cached

    if not is_embedding_enabled():
        raise HTTPException(
            status_code=400,
            detail="Embeddings are not configured. Set OPENROUTER_API_KEY to enable clustering.",
        )
    queued_jobs = enqueue_embedding_jobs(db, papers)

    valid_papers, vectors, _ = collect_consistent_embeddings(papers)

    if len(valid_papers) < 2:
        return cache_set(db, cache_key, {"clusters": [], "nodes": [], "pending_embeddings": len(queued_jobs)})

    k = req.k if req.k and req.k >= 2 else auto_k(len(valid_papers))
    k = min(k, len(valid_papers))

    labels = kmeans(vectors, k)
    coords = pca_reduce(vectors, 2)

    cluster_map: dict[int, list[int]] = {}
    for i, label in enumerate(labels):
        cluster_map.setdefault(label, []).append(i)

    clusters = []
    for label, indices in sorted(cluster_map.items()):
        members = [valid_papers[i] for i in indices]
        member_vecs = [vectors[i] for i in indices]
        centroid = [sum(v[d] for v in member_vecs) / len(member_vecs) for d in range(len(member_vecs[0]))]
        keywords = []
        for i in indices:
            for tag in valid_papers[i].tags:
                if tag.name not in keywords:
                    keywords.append(tag.name)
        clusters.append({
            "id": label,
            "count": len(indices),
            "keywords": keywords[:8],
            "centroid_similarity": round(cosine_similarity(centroid, centroid), 4),
        })

    nodes = []
    for i, paper in enumerate(valid_papers):
        nodes.append({
            **paper_summary_dict(paper),
            "cluster": labels[i],
            "x": round(coords[i][0], 4) if i < len(coords) else 0.0,
            "y": round(coords[i][1], 4) if i < len(coords) else 0.0,
        })

    return cache_set(db, cache_key, {"k": k, "clusters": clusters, "nodes": nodes, "pending_embeddings": len(queued_jobs)})
