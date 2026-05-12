from __future__ import annotations

import json
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..arxiv_client import extract_doi
from ..bibtex_parser import parse_bib
from ..database import get_db
from ..jobs import (
    add_paper_payload,
    enqueue_citation_jobs,
    enqueue_embedding_jobs,
    enqueue_job,
    job_to_dict,
    paper_lookup_key,
)
from ..models import Collection, CollectionTopic, NoteTopicAnnotation, Paper, Tag
from ..note_docs import markdown_to_note_doc, note_doc_block_ids, note_doc_to_markdown, normalize_note_doc
from ..schemas import AddPaperRequest, BatchPapersRequest, RefreshRequest, UpdatePaperRequest
from ..semantic_cache import clear_semantic_cache
from ..serializers import (
    load_note_annotations_by_paper,
    load_survey_topics_by_paper,
    load_topic_matches_by_paper,
    paper_to_dict,
)

router = APIRouter()


@router.get("/api/papers")
def list_papers(
    q: str = Query(""),
    collection_id: Optional[int] = Query(None),
    topic_id: Optional[int] = Query(None),
    offset: int = Query(0, ge=0),
    limit: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    query = db.query(Paper)
    if q:
        like = f"%{q}%"
        query = query.filter(
            or_(Paper.title.ilike(like), Paper.abstract.ilike(like), Paper.arxiv_id.ilike(like), Paper.doi.ilike(like))
        )
    if collection_id is not None:
        query = query.filter(Paper.collections.any(Collection.id == collection_id))
    if topic_id is not None:
        if collection_id is None:
            raise HTTPException(status_code=400, detail="Topic filtering requires a collection")
        topic = db.query(CollectionTopic).filter(
            CollectionTopic.id == topic_id,
            CollectionTopic.collection_id == collection_id,
        ).first()
        if not topic:
            raise HTTPException(status_code=404, detail="Survey topic not found")
        query = query.join(NoteTopicAnnotation, NoteTopicAnnotation.paper_id == Paper.id).filter(
            NoteTopicAnnotation.collection_id == collection_id,
            NoteTopicAnnotation.topic_id == topic_id,
        ).distinct()
    query = query.order_by(Paper.added_date.desc())
    total = query.count()
    if limit > 0:
        papers = query.offset(offset).limit(limit).all()
    else:
        papers = query.all()
    paper_ids = [paper.id for paper in papers]
    survey_topics_by_paper = load_survey_topics_by_paper(db, paper_ids, collection_id)
    note_annotations_by_paper = load_note_annotations_by_paper(db, paper_ids, collection_id)
    topic_matches_by_paper = load_topic_matches_by_paper(db, paper_ids, collection_id, topic_id)
    items = []
    for paper in papers:
        item = paper_to_dict(paper)
        item["survey_topics"] = survey_topics_by_paper.get(paper.id, [])
        item["survey_topic_ids"] = [topic["id"] for topic in item["survey_topics"]]
        item["note_annotations"] = note_annotations_by_paper.get(paper.id, [])
        item["topic_matches"] = topic_matches_by_paper.get(paper.id, [])
        items.append(item)
    return {"papers": items, "total": total}


@router.post("/api/papers")
async def add_paper(req: AddPaperRequest, db: Session = Depends(get_db)):
    lookup_key = paper_lookup_key(req.url, req.doi)
    if not lookup_key:
        raise HTTPException(status_code=400, detail="Enter an arXiv URL/ID or DOI")
    label_input = (req.url or req.doi or lookup_key).strip()
    job, created = enqueue_job(
        db,
        "add_paper",
        add_paper_payload(req.url, req.collection_id, req.doi),
        label=f"Add paper {label_input}",
    )
    return {"job": job_to_dict(job), "queued": created}


def _papers_by_id_or_404(db: Session, paper_ids: list[int]) -> list[Paper]:
    ordered_ids = []
    for paper_id in paper_ids:
        if paper_id not in ordered_ids:
            ordered_ids.append(paper_id)
    if not ordered_ids:
        raise HTTPException(status_code=400, detail="Select at least one paper")
    rows = db.query(Paper).filter(Paper.id.in_(ordered_ids)).all()
    by_id = {paper.id: paper for paper in rows}
    missing_ids = [paper_id for paper_id in ordered_ids if paper_id not in by_id]
    if missing_ids:
        raise HTTPException(status_code=404, detail=f"Paper not found: {missing_ids[0]}")
    return [by_id[paper_id] for paper_id in ordered_ids]


@router.patch("/api/papers/batch")
def batch_update_papers(req: BatchPapersRequest, db: Session = Depends(get_db)):
    papers = _papers_by_id_or_404(db, req.paper_ids)
    action = req.action.strip().lower()
    deleted_ids: list[int] = []

    if action == "set_read":
        if req.read is None:
            raise HTTPException(status_code=400, detail="read is required for set_read")
        for paper in papers:
            paper.read = req.read

    elif action == "add_tags":
        tags = db.query(Tag).filter(Tag.id.in_(req.tag_ids)).all()
        found_ids = {tag.id for tag in tags}
        missing_ids = [tag_id for tag_id in req.tag_ids if tag_id not in found_ids]
        if missing_ids:
            raise HTTPException(status_code=404, detail=f"Tag not found: {missing_ids[0]}")
        for paper in papers:
            existing = {tag.id for tag in paper.tags}
            for tag in tags:
                if tag.id not in existing:
                    paper.tags.append(tag)

    elif action == "remove_tag":
        tag_id = req.tag_ids[0] if req.tag_ids else None
        if tag_id is None:
            raise HTTPException(status_code=400, detail="tag_ids is required for remove_tag")
        tag = db.query(Tag).filter(Tag.id == tag_id).first()
        if not tag:
            raise HTTPException(status_code=404, detail="Tag not found")
        for paper in papers:
            if tag in paper.tags:
                paper.tags.remove(tag)

    elif action in {"add_collection", "remove_collection", "move_to_collection"}:
        if req.collection_id is None:
            raise HTTPException(status_code=400, detail="collection_id is required")
        collection = db.query(Collection).filter(Collection.id == req.collection_id).first()
        if not collection:
            raise HTTPException(status_code=404, detail="Collection not found")
        for paper in papers:
            if action == "add_collection":
                if collection not in paper.collections:
                    paper.collections.append(collection)
            elif action == "remove_collection":
                db.query(NoteTopicAnnotation).filter(
                    NoteTopicAnnotation.paper_id == paper.id,
                    NoteTopicAnnotation.collection_id == collection.id,
                ).delete()
                if collection in paper.collections:
                    paper.collections.remove(collection)
            else:
                current_collections = list(paper.collections)
                for current in current_collections:
                    if current.id == collection.id:
                        continue
                    db.query(NoteTopicAnnotation).filter(
                        NoteTopicAnnotation.paper_id == paper.id,
                        NoteTopicAnnotation.collection_id == current.id,
                    ).delete()
                    paper.collections.remove(current)
                if collection not in paper.collections:
                    paper.collections.append(collection)

    elif action == "delete":
        deleted_ids = [paper.id for paper in papers]
        for paper in papers:
            db.query(NoteTopicAnnotation).filter(NoteTopicAnnotation.paper_id == paper.id).delete()
            db.delete(paper)

    else:
        raise HTTPException(status_code=400, detail=f"Unsupported batch action: {req.action}")

    db.commit()
    clear_semantic_cache(db)
    if deleted_ids:
        return {"papers": [], "deleted_ids": deleted_ids}
    for paper in papers:
        db.refresh(paper)
    return {"papers": [paper_to_dict(paper) for paper in papers], "deleted_ids": []}


@router.post("/api/papers/import")
async def import_bibtex(
    file: UploadFile = File(...),
    collection_id: Optional[int] = Form(None),
    db: Session = Depends(get_db),
):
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
    queued_jobs = []
    no_arxiv = []
    for entry in entries:
        arxiv_id = entry.get("arxiv_id")
        if not arxiv_id:
            no_arxiv.append(entry.get("key"))
            continue
        job, _ = enqueue_job(
            db,
            "add_paper",
            add_paper_payload(arxiv_id, collection_id),
            label=f"Import {entry.get('key') or arxiv_id}",
            dedupe_key=f"add_paper:arxiv:{arxiv_id}",
        )
        queued_jobs.append(job_to_dict(job))
    return {
        "total": len(entries),
        "queued": len(queued_jobs),
        "no_arxiv": len(no_arxiv),
        "skipped_keys": no_arxiv,
        "jobs": queued_jobs,
    }


@router.post("/api/papers/refresh-metadata")
async def refresh_papers_metadata(
    req: Optional[RefreshRequest] = None,
    paper_id: Optional[int] = Query(None),
    db: Session = Depends(get_db),
):
    query = db.query(Paper)
    ids = req.paper_ids if req and req.paper_ids else ([paper_id] if paper_id is not None else None)
    if ids:
        query = query.filter(Paper.id.in_(ids))
    papers = query.order_by(Paper.id).all()
    if not papers:
        raise HTTPException(status_code=404, detail="No papers found")
    citation_jobs = enqueue_citation_jobs(db, papers)
    embedding_jobs = enqueue_embedding_jobs(db, papers)
    return {
        "citation_jobs": [job_to_dict(job) for job in citation_jobs],
        "embedding_jobs": [job_to_dict(job) for job in embedding_jobs],
        "queued": len(citation_jobs) + len(embedding_jobs),
    }


@router.get("/api/papers/{paper_id}")
def get_paper(paper_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Paper not found")
    return paper_to_dict(p)


@router.patch("/api/papers/{paper_id}")
def update_paper(paper_id: int, req: UpdatePaperRequest, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Paper not found")
    if req.read is not None:
        p.read = req.read
    if req.notes is not None:
        p.notes = req.notes
        p.note_doc = json.dumps(markdown_to_note_doc(req.notes), separators=(",", ":"))
    if req.note_doc is not None:
        note_doc = normalize_note_doc(req.note_doc, p.notes)
        p.note_doc = json.dumps(note_doc, separators=(",", ":"))
        p.notes = note_doc_to_markdown(note_doc)
        block_ids = note_doc_block_ids(note_doc)
        if block_ids:
            db.query(NoteTopicAnnotation).filter(
                NoteTopicAnnotation.paper_id == paper_id,
                ~NoteTopicAnnotation.block_id.in_(block_ids),
            ).delete(synchronize_session=False)
        else:
            db.query(NoteTopicAnnotation).filter(NoteTopicAnnotation.paper_id == paper_id).delete()
    if req.url is not None:
        p.url = req.url.strip()
    if req.pdf_url is not None:
        p.pdf_url = req.pdf_url.strip()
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
    clear_semantic_cache(db)
    return paper_to_dict(p)


@router.delete("/api/papers/{paper_id}")
def delete_paper(paper_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Paper not found")
    db.query(NoteTopicAnnotation).filter(NoteTopicAnnotation.paper_id == paper_id).delete()
    db.delete(p)
    db.commit()
    clear_semantic_cache(db)
    return {"ok": True}


@router.post("/api/papers/{paper_id}/collections/{collection_id}")
def add_to_collection(paper_id: int, collection_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    c = db.query(Collection).filter(Collection.id == collection_id).first()
    if not p or not c:
        raise HTTPException(status_code=404, detail="Not found")
    if c not in p.collections:
        p.collections.append(c)
        db.commit()
        db.refresh(p)
        clear_semantic_cache(db)
    return paper_to_dict(p)


@router.delete("/api/papers/{paper_id}/collections/{collection_id}")
def remove_from_collection(paper_id: int, collection_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    c = db.query(Collection).filter(Collection.id == collection_id).first()
    if not p or not c:
        raise HTTPException(status_code=404, detail="Not found")
    if c in p.collections:
        db.query(NoteTopicAnnotation).filter(
            NoteTopicAnnotation.paper_id == paper_id,
            NoteTopicAnnotation.collection_id == collection_id,
        ).delete()
        p.collections.remove(c)
        db.commit()
        db.refresh(p)
        clear_semantic_cache(db)
    return paper_to_dict(p)
