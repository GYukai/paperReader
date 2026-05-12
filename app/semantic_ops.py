from __future__ import annotations

from datetime import datetime

from sqlalchemy.orm import Session

from .embeddings import cosine_similarity, deserialize_embedding, embed_texts, get_embedding_model, is_embedding_enabled, serialize_embedding
from .models import Collection, GraphNodePosition, Paper
from .serializers import paper_summary_dict, relation_type_to_dict
from .clustering import pca_reduce


def paper_time_value(p: Paper) -> int:
    raw = (p.published_date or (p.added_date.isoformat()[:10] if p.added_date else "")).strip()
    try:
        return datetime.fromisoformat(raw).toordinal()
    except ValueError:
        return p.id


def normalize_similarity_scores(scores: list[float]) -> list[float]:
    """Rescale raw cosine similarities to 0-1 range using min-max normalization."""
    if not scores:
        return []
    low = min(scores)
    high = max(scores)
    if high == low:
        return [1.0 for _ in scores]
    return [round((score - low) / (high - low), 4) for score in scores]


def similarity_payload(raw_similarity: float, normalized_similarity: float) -> dict:
    return {
        "raw_similarity": round(raw_similarity, 4),
        "normalized_similarity": round(normalized_similarity, 4),
    }


def graph_scope_collection_id(collection_id: int | None) -> int:
    return collection_id or 0


def graph_scope_query(db: Session, collection_id: int | None):
    query = db.query(Paper)
    if collection_id is not None:
        query = query.filter(Paper.collections.any(Collection.id == collection_id))
    return query


def load_graph_manual_y_map(db: Session, paper_ids: list[int], collection_id: int | None) -> dict[int, float]:
    if not paper_ids:
        return {}
    scope_id = graph_scope_collection_id(collection_id)
    entries = db.query(GraphNodePosition).filter(
        GraphNodePosition.paper_id.in_(paper_ids),
        GraphNodePosition.collection_id == scope_id,
    ).all()
    return {
        entry.paper_id: entry.manual_y
        for entry in entries
        if entry.manual_y is not None
    }


async def populate_paper_embeddings(papers: list[Paper]) -> tuple[bool, bool]:
    """Populate missing embeddings in small batches.

    Returns `(ready, changed)` where `changed` indicates whether new embeddings
    were created and the caller should commit/refresh.
    """
    target_model = get_embedding_model()
    stale = [
        p for p in papers
        if (not p.abstract_embedding) or ((p.embedding_model or "") != target_model)
    ]
    if not stale:
        return True, False
    if not is_embedding_enabled():
        return False, False

    changed = False
    batch_size = 16
    for start in range(0, len(stale), batch_size):
        batch = stale[start:start + batch_size]
        try:
            model, vectors = await embed_texts([p.abstract for p in batch])
        except Exception:
            continue
        for paper, vector in zip(batch, vectors):
            paper.abstract_embedding = serialize_embedding(vector)
            paper.embedding_model = model
        changed = True
    return True, changed


def build_graph_response(
    papers: list[Paper],
    layout_map: dict[int, tuple[float, float]],
    manual_y_map: dict[int, float] | None = None,
    collection_id: int | None = None,
) -> dict:
    manual_y_map = manual_y_map or {}
    nodes = []
    vectors: dict[int, list[float]] = {}
    for paper in papers:
        layout_x, layout_y = layout_map.get(paper.id, (0.0, 0.0))
        manual_y = manual_y_map.get(paper.id)
        nodes.append({
            **paper_summary_dict(paper),
            "time_ordinal": paper_time_value(paper),
            "embedding_x": layout_x,
            "embedding_y": layout_y,
            "manual_y": round(manual_y, 4) if manual_y is not None else None,
        })
        vec = deserialize_embedding(paper.abstract_embedding)
        if vec:
            vectors[paper.id] = vec

    ids = list(vectors.keys())
    similarity_matrix: dict[str, dict[str, float]] = {}
    for i, id_a in enumerate(ids):
        row: dict[str, float] = {}
        for j in range(i + 1, len(ids)):
            id_b = ids[j]
            sim = cosine_similarity(vectors[id_a], vectors[id_b])
            row[str(id_b)] = round(sim, 4)
        if row:
            similarity_matrix[str(id_a)] = row

    paper_ids = {paper.id for paper in papers}
    relation_links: list[dict] = []
    seen_relations: set[tuple[int, int, int]] = set()
    for paper in papers:
        for relation in paper.outgoing_relations:
            if relation.target_paper_id not in paper_ids:
                continue
            relation_key = (relation.relation_type_id, relation.source_paper_id, relation.target_paper_id)
            if relation_key in seen_relations:
                continue
            seen_relations.add(relation_key)
            relation_links.append({
                "id": relation.id,
                "source": relation.source_paper_id,
                "target": relation.target_paper_id,
                "kind": "relation",
                "label": relation.description or "",
                "description": relation.description or "",
                "relation_type": relation_type_to_dict(relation.relation_type),
            })

    return {
        "nodes": nodes,
        "similarity_matrix": similarity_matrix,
        "relation_links": relation_links,
        "collection_id": collection_id,
    }


def shortlist_papers_for_graph(papers: list[Paper], selected_id: int, max_similar: int = 28) -> list[Paper]:
    selected = next((paper for paper in papers if paper.id == selected_id), None)
    if selected is None:
        return papers

    selected_vec = deserialize_embedding(selected.abstract_embedding)
    if not selected_vec:
        return [selected]

    related_ids = {selected.id}
    for relation in selected.outgoing_relations:
        related_ids.add(relation.target_paper_id)
    for paper in papers:
        for relation in paper.outgoing_relations:
            if relation.target_paper_id == selected.id:
                related_ids.add(paper.id)

    scored: list[tuple[float, Paper]] = []
    indexed = {paper.id: paper for paper in papers}
    for paper in papers:
        if paper.id == selected.id:
            continue
        vector = deserialize_embedding(paper.abstract_embedding)
        if not vector:
            continue
        scored.append((cosine_similarity(selected_vec, vector), paper))

    scored.sort(key=lambda item: item[0], reverse=True)

    chosen_ids = list(related_ids)
    for _, paper in scored:
        if paper.id in related_ids:
            continue
        chosen_ids.append(paper.id)
        if len(chosen_ids) >= max_similar + len(related_ids):
            break

    return [indexed[paper_id] for paper_id in chosen_ids if paper_id in indexed]


def collect_consistent_embeddings(
    papers: list[Paper],
) -> tuple[list[Paper], list[list[float]], tuple[str, int] | None]:
    groups: dict[tuple[str, int], list[tuple[Paper, list[float]]]] = {}
    for paper in papers:
        vector = deserialize_embedding(paper.abstract_embedding)
        if not vector:
            continue
        signature = (paper.embedding_model or "", len(vector))
        groups.setdefault(signature, []).append((paper, vector))

    if not groups:
        return [], [], None

    chosen_signature = max(
        groups,
        key=lambda sig: (
            len(groups[sig]),
            bool(sig[0]),
            sig[1],
            sig[0],
        ),
    )
    chosen_group = groups[chosen_signature]
    return (
        [paper for paper, _ in chosen_group],
        [vector for _, vector in chosen_group],
        chosen_signature,
    )


def build_embedding_layout(papers: list[Paper]) -> dict[int, tuple[float, float]]:
    embedded_papers, vectors, _ = collect_consistent_embeddings(papers)
    if not embedded_papers:
        return {}

    coords = pca_reduce(vectors, 2)
    layout: dict[int, tuple[float, float]] = {}
    for paper, coord in zip(embedded_papers, coords):
        x = coord[0] if len(coord) > 0 else 0.0
        y = coord[1] if len(coord) > 1 else 0.0
        layout[paper.id] = (round(x, 4), round(y, 4))
    return layout
