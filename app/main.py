from __future__ import annotations
import asyncio
from datetime import datetime
from uuid import uuid4
from fastapi import FastAPI, Depends, HTTPException, Query, UploadFile, File
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from sqlalchemy import or_, func
from pydantic import BaseModel
from typing import Optional
import os

from .database import engine, get_db, Base, ensure_schema, SessionLocal
from .models import Paper, Tag, Collection
from .arxiv_client import extract_arxiv_id, fetch_paper, fetch_citation_count_for_arxiv
from .bibtex_parser import parse_bib
from .embeddings import (
    cosine_similarity,
    deserialize_embedding,
    embed_texts,
    is_embedding_enabled,
    serialize_embedding,
)

Base.metadata.create_all(bind=engine)
ensure_schema()

app = FastAPI(title="Paper Reader")
import_jobs: dict[str, dict] = {}

# ---------- Schemas ----------

class AddPaperRequest(BaseModel):
    url: str

class UpdatePaperRequest(BaseModel):
    read: Optional[bool] = None
    notes: Optional[str] = None
    tag_ids: Optional[list[int]] = None
    citation_count: Optional[int] = None
    citation_source: Optional[str] = None

class CreateTagRequest(BaseModel):
    name: str
    color: str = "#6366f1"

class CreateCollectionRequest(BaseModel):
    name: str
    color: str = "#6366f1"
    parent_id: Optional[int] = None

class UpdateCollectionRequest(BaseModel):
    name: Optional[str] = None
    color: Optional[str] = None
    parent_id: Optional[int] = None


class GraphRequest(BaseModel):
    paper_ids: list[int]
    selected_id: Optional[int] = None


# ---------- Helpers ----------

def paper_to_dict(p: Paper) -> dict:
    return {
        "id": p.id,
        "arxiv_id": p.arxiv_id,
        "title": p.title,
        "authors": p.authors or [],
        "abstract": p.abstract or "",
        "published_date": p.published_date or "",
        "url": p.url or "",
        "pdf_url": p.pdf_url or "",
        "citation_count": p.citation_count or 0,
        "citation_last_refreshed": p.citation_last_refreshed.isoformat() if p.citation_last_refreshed else "",
        "citation_refresh_error": p.citation_refresh_error or "",
        "citation_source": p.citation_source or "",
        "read": p.read,
        "notes": p.notes or "",
        "added_date": p.added_date.isoformat() if p.added_date else "",
        "tags": [{"id": t.id, "name": t.name, "color": t.color} for t in p.tags],
        "collections": [{"id": c.id, "name": c.name, "color": c.color} for c in p.collections],
    }

def collection_to_dict(c: Collection) -> dict:
    return {
        "id": c.id,
        "name": c.name,
        "color": c.color,
        "parent_id": c.parent_id,
    }


def paper_time_value(p: Paper) -> int:
    raw = (p.published_date or (p.added_date.isoformat()[:10] if p.added_date else "")).strip()
    try:
        return datetime.fromisoformat(raw).toordinal()
    except ValueError:
        return p.id


async def populate_paper_embeddings(papers: list[Paper]) -> bool:
    """Populate missing embeddings in small batches."""
    missing = [p for p in papers if not p.abstract_embedding]
    if not missing:
        return True
    if not is_embedding_enabled():
        return False

    batch_size = 16
    for start in range(0, len(missing), batch_size):
        batch = missing[start:start + batch_size]
        model, vectors = await embed_texts([p.abstract for p in batch])
        for paper, vector in zip(batch, vectors):
            paper.abstract_embedding = serialize_embedding(vector)
            paper.embedding_model = model
    return True


async def refresh_paper_metadata(db: Session, papers: list[Paper]) -> dict:
    refreshed_citations = 0
    embedded = 0
    logs = []

    ordered = sorted(
        papers,
        key=lambda paper: (
            0 if (paper.citation_count or 0) == 0 else 1,
            0 if paper.citation_refresh_error else 1,
            paper.citation_last_refreshed or datetime.min,
            paper.id,
        ),
    )

    for paper in ordered:
        previous = paper.citation_count or 0
        try:
            citation_count = await fetch_citation_count_for_arxiv(paper.arxiv_id)
            if previous != citation_count:
                paper.citation_count = citation_count
                refreshed_citations += 1
            paper.citation_last_refreshed = datetime.utcnow()
            paper.citation_refresh_error = ""
            paper.citation_source = "Semantic Scholar"
            logs.append({
                "paper_id": paper.id,
                "title": paper.title,
                "arxiv_id": paper.arxiv_id,
                "status": "updated" if previous != citation_count else "unchanged",
                "previous_citations": previous,
                "citation_count": citation_count,
                "error": None,
            })
        except Exception as exc:
            paper.citation_last_refreshed = datetime.utcnow()
            paper.citation_refresh_error = str(exc)
            logs.append({
                "paper_id": paper.id,
                "title": paper.title,
                "arxiv_id": paper.arxiv_id,
                "status": "error",
                "previous_citations": previous,
                "citation_count": previous,
                "error": str(exc),
            })

    missing_before = sum(1 for paper in papers if not paper.abstract_embedding)
    embeddings_ready = await populate_paper_embeddings(papers)
    if embeddings_ready:
        embedded = missing_before - sum(1 for paper in papers if not paper.abstract_embedding)

    db.commit()
    for paper in papers:
        db.refresh(paper)

    return {
        "total": len(papers),
        "citations_updated": refreshed_citations,
        "embeddings_created": embedded,
        "embeddings_enabled": embeddings_ready,
        "logs": logs,
    }


async def run_import_job(job_id: str, entries: list[dict]):
    db = SessionLocal()
    job = import_jobs[job_id]
    try:
      job["status"] = "running"
      for entry in entries:
          key, arxiv_id = entry["key"], entry["arxiv_id"]
          if arxiv_id is None:
              result = {"key": key, "arxiv_id": None, "status": "no_arxiv", "title": None, "error": None}
              job["results"].append(result)
              job["no_arxiv"] += 1
              job["processed"] += 1
              continue

          existing = db.query(Paper).filter(Paper.arxiv_id == arxiv_id).first()
          if existing:
              result = {"key": key, "arxiv_id": arxiv_id, "status": "duplicate", "title": existing.title, "error": None}
              job["results"].append(result)
              job["duplicate"] += 1
              job["processed"] += 1
              continue

          try:
              meta = await fetch_paper(arxiv_id)
              paper = Paper(**meta)
              db.add(paper)
              await populate_paper_embeddings([paper])
              db.commit()
              db.refresh(paper)
              result = {"key": key, "arxiv_id": arxiv_id, "status": "added", "title": paper.title, "error": None}
              job["results"].append(result)
              job["added"] += 1
          except Exception as e:
              db.rollback()
              result = {"key": key, "arxiv_id": arxiv_id, "status": "error", "title": None, "error": str(e)}
              job["results"].append(result)
              job["error"] += 1

          job["processed"] += 1
          job["updated_at"] = datetime.utcnow().isoformat()

      job["status"] = "completed"
      job["updated_at"] = datetime.utcnow().isoformat()
    except Exception as exc:
      job["status"] = "failed"
      job["detail"] = str(exc)
      job["updated_at"] = datetime.utcnow().isoformat()
    finally:
      db.close()


def build_graph_nodes(papers: list[Paper], selected_id: Optional[int]) -> list[dict]:
    selected = next((paper for paper in papers if paper.id == selected_id), None)
    if selected is None:
        selected = max(papers, key=lambda paper: paper.citation_count or 0)

    selected_vec = deserialize_embedding(selected.abstract_embedding)
    if not selected_vec:
        return []

    others: list[tuple[float, Paper, list[float]]] = []
    for paper in papers:
        if paper.id == selected.id:
            continue
        vector = deserialize_embedding(paper.abstract_embedding)
        if not vector:
            continue
        others.append((cosine_similarity(selected_vec, vector), paper, vector))

    others.sort(key=lambda item: item[0], reverse=True)
    anchor_a = others[0][2] if others else None
    anchor_b = others[1][2] if len(others) > 1 else None

    nodes = [{
        **paper_to_dict(selected),
        "is_selected": True,
        "similarity": 1.0,
        "time_value": paper_time_value(selected),
        "semantic_y": 0.0,
    }]

    for similarity, paper, vector in others:
        if anchor_a and anchor_b:
            semantic_y = cosine_similarity(vector, anchor_a) - cosine_similarity(vector, anchor_b)
        elif anchor_a:
            semantic_y = cosine_similarity(vector, anchor_a) - similarity
        else:
            semantic_y = 0.0
        nodes.append({
            **paper_to_dict(paper),
            "is_selected": False,
            "similarity": round(similarity, 4),
            "time_value": paper_time_value(paper),
            "semantic_y": round(semantic_y, 4),
        })
    return nodes


# ---------- Papers ----------

@app.get("/api/papers")
def list_papers(
    q: str = Query(""),
    collection_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
):
    query = db.query(Paper)
    if q:
        like = f"%{q}%"
        query = query.filter(
            or_(Paper.title.ilike(like), Paper.abstract.ilike(like), Paper.arxiv_id.ilike(like))
        )
    if collection_id is not None:
        query = query.filter(Paper.collections.any(Collection.id == collection_id))
    papers = query.order_by(Paper.added_date.desc()).all()
    return [paper_to_dict(p) for p in papers]


@app.post("/api/papers")
async def add_paper(req: AddPaperRequest, db: Session = Depends(get_db)):
    arxiv_id = extract_arxiv_id(req.url)
    if not arxiv_id:
        raise HTTPException(status_code=400, detail="Could not parse arXiv ID from URL")
    existing = db.query(Paper).filter(Paper.arxiv_id == arxiv_id).first()
    if existing:
        return {"paper": paper_to_dict(existing), "created": False}
    meta = await fetch_paper(arxiv_id)
    paper = Paper(**meta)
    db.add(paper)
    await populate_paper_embeddings([paper])
    db.commit()
    db.refresh(paper)
    return {"paper": paper_to_dict(paper), "created": True}


@app.get("/api/papers/{paper_id}")
def get_paper(paper_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Paper not found")
    return paper_to_dict(p)


@app.patch("/api/papers/{paper_id}")
def update_paper(paper_id: int, req: UpdatePaperRequest, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Paper not found")
    if req.read is not None:
        p.read = req.read
    if req.notes is not None:
        p.notes = req.notes
    if req.tag_ids is not None:
        p.tags = db.query(Tag).filter(Tag.id.in_(req.tag_ids)).all()
    if req.citation_count is not None:
        p.citation_count = req.citation_count
        p.citation_last_refreshed = datetime.utcnow()
        p.citation_refresh_error = ""
    if req.citation_source is not None:
        p.citation_source = req.citation_source
    db.commit()
    db.refresh(p)
    return paper_to_dict(p)


@app.delete("/api/papers/{paper_id}")
def delete_paper(paper_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Paper not found")
    db.delete(p)
    db.commit()
    return {"ok": True}


@app.post("/api/papers/{paper_id}/collections/{collection_id}")
def add_to_collection(paper_id: int, collection_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    c = db.query(Collection).filter(Collection.id == collection_id).first()
    if not p or not c:
        raise HTTPException(status_code=404, detail="Not found")
    if c not in p.collections:
        p.collections.append(c)
        db.commit()
        db.refresh(p)
    return paper_to_dict(p)


@app.delete("/api/papers/{paper_id}/collections/{collection_id}")
def remove_from_collection(paper_id: int, collection_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    c = db.query(Collection).filter(Collection.id == collection_id).first()
    if not p or not c:
        raise HTTPException(status_code=404, detail="Not found")
    if c in p.collections:
        p.collections.remove(c)
        db.commit()
        db.refresh(p)
    return paper_to_dict(p)


@app.get("/api/papers/{paper_id}/similar")
async def similar_papers(paper_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Paper not found")

    others = db.query(Paper).filter(Paper.id != paper_id).all()
    if not others:
        return []

    ready = await populate_paper_embeddings([p, *others])
    if not ready:
        raise HTTPException(
            status_code=400,
            detail="Embeddings are not configured. Set OPENROUTER_API_KEY to enable semantic similarity.",
        )
    db.commit()
    db.refresh(p)
    for other in others:
        db.refresh(other)

    base_vec = deserialize_embedding(p.abstract_embedding)
    if not base_vec:
        return []

    scored = []
    for other in others:
        other_vec = deserialize_embedding(other.abstract_embedding)
        if not other_vec:
            continue
        scored.append((cosine_similarity(base_vec, other_vec), other))

    scored.sort(key=lambda item: item[0], reverse=True)
    return [
        {**paper_to_dict(other), "similarity": round(score, 4)}
        for score, other in scored[:10]
        if score > 0
    ]


@app.get("/api/papers/{paper_id}/graph")
async def graph_papers(paper_id: int, db: Session = Depends(get_db)):
    papers = db.query(Paper).order_by(Paper.id).all()
    selected = next((paper for paper in papers if paper.id == paper_id), None)
    if not selected:
        raise HTTPException(status_code=404, detail="Paper not found")
    if len(papers) == 1:
        only = {
            **paper_to_dict(selected),
            "is_selected": True,
            "similarity": 1.0,
            "time_value": paper_time_value(selected),
            "semantic_y": 0.0,
        }
        return {"selected_id": paper_id, "y_axis": "secondary embedding dimension (topic spread)", "nodes": [only]}

    ready = await populate_paper_embeddings(papers)
    if not ready:
        raise HTTPException(
            status_code=400,
            detail="Embeddings are not configured. Set OPENROUTER_API_KEY to enable the graph view.",
        )

    db.commit()
    for paper in papers:
        db.refresh(paper)

    return {"selected_id": paper_id, "y_axis": "secondary embedding dimension (topic spread)", "nodes": build_graph_nodes(papers, paper_id)}


@app.post("/api/graph")
async def graph_subset(req: GraphRequest, db: Session = Depends(get_db)):
    if not req.paper_ids:
        raise HTTPException(status_code=400, detail="No papers selected for graph")
    papers = db.query(Paper).filter(Paper.id.in_(req.paper_ids)).all()
    if not papers:
        raise HTTPException(status_code=404, detail="No papers found")
    ready = await populate_paper_embeddings(papers)
    if not ready:
        raise HTTPException(
            status_code=400,
            detail="Embeddings are not configured. Set OPENROUTER_API_KEY to enable the graph view.",
        )
    db.commit()
    for paper in papers:
        db.refresh(paper)
    selected_id = req.selected_id if any(paper.id == req.selected_id for paper in papers) else None
    return {
        "selected_id": selected_id,
        "y_axis": "secondary embedding dimension (topic spread)",
        "nodes": build_graph_nodes(papers, selected_id),
    }


# ---------- BibTeX import ----------

@app.post("/api/papers/import")
async def import_bibtex(file: UploadFile = File(...)):
    if not file.filename or not file.filename.lower().endswith(".bib"):
        raise HTTPException(status_code=400, detail="Please upload a .bib file")
    raw = await file.read()
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        try:
            text = raw.decode("latin-1")
        except Exception:
            raise HTTPException(status_code=400, detail="Cannot decode file")
    entries = parse_bib(text)
    if not entries:
        raise HTTPException(status_code=400, detail="No BibTeX entries found in file")
    job_id = uuid4().hex
    import_jobs[job_id] = {
        "job_id": job_id,
        "status": "queued",
        "total": len(entries),
        "processed": 0,
        "added": 0,
        "duplicate": 0,
        "no_arxiv": 0,
        "error": 0,
        "results": [],
        "updated_at": datetime.utcnow().isoformat(),
        "detail": None,
    }
    asyncio.create_task(run_import_job(job_id, entries))
    return import_jobs[job_id]


@app.get("/api/papers/import/{job_id}")
async def import_bibtex_status(job_id: str):
    job = import_jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Import job not found")
    return job


@app.post("/api/papers/refresh-metadata")
async def refresh_papers_metadata(
    paper_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
):
    query = db.query(Paper)
    if paper_id is not None:
        query = query.filter(Paper.id == paper_id)
    papers = query.order_by(Paper.id).all()
    if not papers:
        raise HTTPException(status_code=404, detail="No papers found")
    return await refresh_paper_metadata(db, papers)


# ---------- Tags ----------

@app.get("/api/tags")
def list_tags(db: Session = Depends(get_db)):
    return [{"id": t.id, "name": t.name, "color": t.color} for t in db.query(Tag).order_by(Tag.name).all()]


@app.post("/api/tags")
def create_tag(req: CreateTagRequest, db: Session = Depends(get_db)):
    existing = db.query(Tag).filter(func.lower(Tag.name) == req.name.lower()).first()
    if existing:
        return {"id": existing.id, "name": existing.name, "color": existing.color}
    tag = Tag(name=req.name, color=req.color)
    db.add(tag)
    db.commit()
    db.refresh(tag)
    return {"id": tag.id, "name": tag.name, "color": tag.color}


@app.delete("/api/tags/{tag_id}")
def delete_tag(tag_id: int, db: Session = Depends(get_db)):
    tag = db.query(Tag).filter(Tag.id == tag_id).first()
    if not tag:
        raise HTTPException(status_code=404, detail="Tag not found")
    db.delete(tag)
    db.commit()
    return {"ok": True}


# ---------- Collections ----------

@app.get("/api/collections")
def list_collections(db: Session = Depends(get_db)):
    return [collection_to_dict(c) for c in db.query(Collection).order_by(Collection.name).all()]


@app.post("/api/collections")
def create_collection(req: CreateCollectionRequest, db: Session = Depends(get_db)):
    col = Collection(name=req.name, color=req.color, parent_id=req.parent_id)
    db.add(col)
    db.commit()
    db.refresh(col)
    return collection_to_dict(col)


@app.patch("/api/collections/{col_id}")
def update_collection(col_id: int, req: UpdateCollectionRequest, db: Session = Depends(get_db)):
    col = db.query(Collection).filter(Collection.id == col_id).first()
    if not col:
        raise HTTPException(status_code=404, detail="Collection not found")
    if req.name is not None:
        col.name = req.name
    if req.color is not None:
        col.color = req.color
    if req.parent_id is not None:
        col.parent_id = req.parent_id
    db.commit()
    db.refresh(col)
    return collection_to_dict(col)


@app.delete("/api/collections/{col_id}")
def delete_collection(col_id: int, db: Session = Depends(get_db)):
    col = db.query(Collection).filter(Collection.id == col_id).first()
    if not col:
        raise HTTPException(status_code=404, detail="Collection not found")
    db.delete(col)
    db.commit()
    return {"ok": True}


# ---------- Static files ----------

static_dir = os.path.join(os.path.dirname(__file__), "..", "static")
assets_dir = os.path.join(static_dir, "assets")

if os.path.isdir(assets_dir):
    app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")


@app.get("/")
def index():
    return FileResponse(os.path.join(static_dir, "index.html"))


@app.get("/{full_path:path}")
def spa_fallback(full_path: str):
    """Catch-all: serve index.html for any non-API path (SPA routing)."""
    return FileResponse(os.path.join(static_dir, "index.html"))
