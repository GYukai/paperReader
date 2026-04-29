from __future__ import annotations
import asyncio
import hashlib
import json
import re
from datetime import datetime, timedelta
from fastapi import FastAPI, Depends, HTTPException, Query, UploadFile, File, Form
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from sqlalchemy import or_, func
from pydantic import BaseModel
from typing import Optional, Any
import os

from .database import engine, get_db, Base, ensure_schema, SessionLocal
from .models import (
    Paper,
    Tag,
    Collection,
    CollectionTopic,
    NoteTopicAnnotation,
    RelationType,
    PaperRelation,
    SemanticCacheEntry,
    GraphNodePosition,
    BackgroundJob,
)
from .arxiv_client import (
    extract_arxiv_id,
    extract_doi,
    fetch_citation_count_for_arxiv,
    fetch_citation_count_for_doi,
    fetch_paper,
    fetch_paper_by_doi,
)
from .bibtex_parser import parse_bib
from .bibtex_export import biblatex_filename, format_bibtex_export
from .embeddings import (
    cosine_similarity,
    deserialize_embedding,
    embed_texts,
    get_embedding_model,
    is_embedding_enabled,
    serialize_embedding,
)
from .clustering import kmeans, pca_reduce, auto_k

Base.metadata.create_all(bind=engine)
ensure_schema()

app = FastAPI(title="Paper Reader")
SEMANTIC_CACHE_TTL_SECONDS = 120.0
JOB_STATUS_ACTIVE = {"queued", "running", "retry_wait"}
JOB_STATUS_FINAL = {"completed", "failed"}
JOB_RETRY_LIMIT = 5
JOB_POLL_INTERVAL_SECONDS = 1.0
JOB_TIMEOUT_SECONDS = {
    "add_paper": 120.0,
    "citation_refresh": 90.0,
    "embedding_sync": 300.0,
}
job_worker_task: asyncio.Task | None = None


def utcnow() -> datetime:
    return datetime.utcnow()


def parse_json_field(raw: str | None, fallback):
    if not raw:
        return fallback
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return fallback


NOTE_DOC_VERSION = 1
NOTE_BLOCK_TYPES = {"paragraph", "heading", "list", "numbered_list", "quote", "equation", "code"}
LIST_BLOCK_TYPES = {"list", "numbered_list"}
LIST_INDENT_UNIT = 2


def stable_block_id(text: str, index: int) -> str:
    digest = hashlib.sha1(f"{index}:{text}".encode("utf-8")).hexdigest()[:12]
    return f"b-{index + 1}-{digest}"


def normalize_block_indent(value: Any) -> int:
    try:
        numeric = int(value)
    except (TypeError, ValueError):
        return 0
    return max(0, numeric)


def block_indent_prefix(indent: Any) -> str:
    return " " * (normalize_block_indent(indent) * LIST_INDENT_UNIT)


def markdown_to_note_doc(markdown: str | None) -> dict:
    text = markdown or ""
    if not text.strip():
        return {"version": NOTE_DOC_VERSION, "blocks": []}

    blocks = []
    chunks = [re.sub(r"^\n+|\n+$", "", chunk) for chunk in re.split(r"\n\s*\n", text) if chunk.strip()]
    next_index = 0

    def push_block(block_type: str, block_text: str, indent: int = 0) -> None:
        nonlocal next_index
        blocks.append({
            "id": stable_block_id(block_text, next_index),
            "type": block_type,
            "text": block_text,
            "indent": normalize_block_indent(indent) if block_type in LIST_BLOCK_TYPES else 0,
        })
        next_index += 1

    for chunk in chunks:
        block_type = "paragraph"
        block_text = chunk
        if chunk.startswith("```"):
            block_type = "code"
            block_text = re.sub(r"^```[^\n]*\n?", "", chunk)
            block_text = re.sub(r"\n?```$", "", block_text)
        elif re.match(r"^\$\$[\s\S]*\$\$$", chunk):
            block_type = "equation"
            block_text = re.sub(r"^\$\$(?:\n)?", "", chunk)
            block_text = re.sub(r"(?:\n)?\$\$$", "", block_text)
        elif re.match(r"^#{1,6}\s+", chunk):
            block_type = "heading"
            block_text = re.sub(r"^#{1,6}\s+", "", chunk).strip()
        elif chunk.startswith(">"):
            block_type = "quote"
            block_text = "\n".join(line[1:].lstrip() if line.startswith(">") else line for line in chunk.splitlines()).strip()
        elif re.match(r"^\s*\d+\.\s+", chunk):
            block_type = "numbered_list"
        elif re.match(r"^\s*[-*+]\s+", chunk):
            block_type = "list"
        if block_type in LIST_BLOCK_TYPES:
            line_pattern = r"^(\s*)\d+\.\s+(.*)$" if block_type == "numbered_list" else r"^(\s*)[-*+]\s+(.*)$"
            for line in chunk.splitlines():
                match = re.match(line_pattern, line)
                if not match:
                    continue
                leading_spaces, item_text = match.groups()
                indent = len(leading_spaces or "") // LIST_INDENT_UNIT
                push_block(block_type, item_text.strip(), indent)
            continue
        push_block(block_type, block_text)
    return {"version": NOTE_DOC_VERSION, "blocks": blocks}


def normalize_note_doc(value: Any, fallback_markdown: str | None = "") -> dict:
    if value is None:
        return markdown_to_note_doc(fallback_markdown)
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return markdown_to_note_doc(fallback_markdown)
        try:
            value = json.loads(stripped)
        except json.JSONDecodeError:
            return markdown_to_note_doc(value)
    if not isinstance(value, dict):
        return markdown_to_note_doc(fallback_markdown)

    raw_blocks = value.get("blocks")
    if not isinstance(raw_blocks, list):
        return markdown_to_note_doc(fallback_markdown)

    blocks = []
    seen_ids: set[str] = set()
    for index, raw_block in enumerate(raw_blocks):
        if not isinstance(raw_block, dict):
            continue
        text = str(raw_block.get("text") or "")
        block_type = str(raw_block.get("type") or "paragraph")
        if block_type not in NOTE_BLOCK_TYPES:
            block_type = "paragraph"
        block_id = str(raw_block.get("id") or "").strip() or stable_block_id(text, index)
        if block_id in seen_ids:
            block_id = stable_block_id(f"{block_id}:{text}", index)
        seen_ids.add(block_id)
        blocks.append({
            "id": block_id,
            "type": block_type,
            "text": text,
            "indent": normalize_block_indent(raw_block.get("indent")) if block_type in LIST_BLOCK_TYPES else 0,
        })
    return {"version": NOTE_DOC_VERSION, "blocks": blocks}


def note_doc_to_markdown(note_doc: dict) -> str:
    parts = []
    previous_was_list = False
    for block in normalize_note_doc(note_doc).get("blocks", []):
        raw_text = str(block.get("text") or "")
        if not raw_text.strip() and block.get("type") not in {"code", "equation"}:
            continue
        block_type = block.get("type") or "paragraph"
        indent = block_indent_prefix(block.get("indent"))
        part = ""
        if block_type == "heading":
            part = f"## {raw_text.strip()}"
        elif block_type == "quote":
            part = "\n".join(f"> {line}" for line in raw_text.strip().splitlines())
        elif block_type == "list":
            part = f"{indent}- {raw_text.strip()}"
        elif block_type == "numbered_list":
            part = f"{indent}1. {raw_text.strip()}"
        elif block_type == "equation":
            part = f"$$\n{raw_text}\n$$"
        elif block_type == "code":
            part = f"```\n{raw_text}\n```"
        else:
            part = raw_text.strip()
        is_list = block_type in LIST_BLOCK_TYPES
        if is_list and previous_was_list and parts:
            parts[-1] = f"{parts[-1]}\n{part}"
        else:
            parts.append(part)
        previous_was_list = is_list
    return "\n\n".join(parts)


def note_doc_block_ids(note_doc: dict) -> set[str]:
    return {
        str(block.get("id"))
        for block in normalize_note_doc(note_doc).get("blocks", [])
        if block.get("id")
    }


def excerpt_for_text(value: str | None, limit: int = 420) -> str:
    text = re.sub(r"\s+", " ", (value or "").strip())
    return text[:limit]


def normalized_collection_ids(payload: dict | None) -> list[int]:
    payload = payload or {}
    raw_ids = payload.get("collection_ids")
    if isinstance(raw_ids, list):
        values = raw_ids
    elif payload.get("collection_id") is not None:
        values = [payload.get("collection_id")]
    else:
        values = []

    ids: list[int] = []
    for value in values:
        try:
            collection_id = int(value)
        except (TypeError, ValueError):
            continue
        if collection_id > 0 and collection_id not in ids:
            ids.append(collection_id)
    return ids


def add_paper_payload(url: str = "", collection_id: int | None = None, doi: str | None = None) -> dict:
    payload = {"url": (url or "").strip()}
    doi_value = (doi or "").strip()
    if doi_value:
        payload["doi"] = doi_value
    collection_ids = normalized_collection_ids({"collection_id": collection_id})
    if collection_ids:
        payload["collection_ids"] = collection_ids
    return payload


def paper_lookup_key(url: str = "", doi: str | None = None) -> str | None:
    arxiv_id = extract_arxiv_id(url or "")
    if arxiv_id:
        return f"arxiv:{arxiv_id}"
    doi_value = extract_doi(doi) or extract_doi(url)
    if doi_value:
        return f"doi:{doi_value}"
    return None


def citation_lookup_for_paper(paper: Paper) -> tuple[str, str] | None:
    source_type = (paper.source_type or "arxiv").lower()
    if source_type == "doi":
        return ("doi", paper.doi) if paper.doi else None
    if paper.arxiv_id and not paper.arxiv_id.startswith("doi:"):
        return ("arxiv", paper.arxiv_id)
    if paper.doi:
        return ("doi", paper.doi)
    return None


def clear_semantic_cache(db: Session):
    db.query(SemanticCacheEntry).delete()
    db.commit()


def job_to_dict(job: BackgroundJob) -> dict:
    return {
        "id": job.id,
        "job_type": job.job_type,
        "status": job.status,
        "label": job.label,
        "payload": parse_json_field(job.payload, {}),
        "result": parse_json_field(job.result, {}),
        "attempt_history": parse_json_field(job.attempt_history, []),
        "error": job.error or "",
        "paper_id": job.paper_id,
        "attempt_count": job.attempt_count,
        "max_attempts": job.max_attempts,
        "available_at": job.available_at.isoformat() if job.available_at else "",
        "started_at": job.started_at.isoformat() if job.started_at else "",
        "completed_at": job.completed_at.isoformat() if job.completed_at else "",
        "created_at": job.created_at.isoformat() if job.created_at else "",
        "updated_at": job.updated_at.isoformat() if job.updated_at else "",
    }


def assign_paper_to_collections(db: Session, paper: Paper, collection_ids: list[int]) -> list[Collection]:
    if not collection_ids:
        return []

    collections = db.query(Collection).filter(Collection.id.in_(collection_ids)).all()
    found_ids = {collection.id for collection in collections}
    missing_ids = [collection_id for collection_id in collection_ids if collection_id not in found_ids]
    if missing_ids:
        raise ValueError(f"Collection not found: {missing_ids[0]}")

    changed = False
    for collection in collections:
        if collection not in paper.collections:
            paper.collections.append(collection)
            changed = True
    if changed:
        db.commit()
        db.refresh(paper)
    return collections


def dedupe_key_for_job(job_type: str, payload: dict) -> str | None:
    if job_type == "add_paper":
        lookup_key = paper_lookup_key(payload.get("url", ""), payload.get("doi"))
        return f"add_paper:{lookup_key}" if lookup_key else None
    if job_type == "citation_refresh":
        paper_id = payload.get("paper_id")
        return f"citation_refresh:{paper_id}" if paper_id is not None else None
    if job_type == "embedding_sync":
        paper_id = payload.get("paper_id")
        model = get_embedding_model()
        return f"embedding_sync:{paper_id}:{model}" if paper_id is not None else None
    return None


def append_job_attempt_history(
    job: BackgroundJob,
    *,
    status: str,
    error: str = "",
    result: dict | None = None,
):
    history = parse_json_field(job.attempt_history, [])
    if not isinstance(history, list):
        history = []
    history.append({
        "attempt": job.attempt_count or 0,
        "status": status,
        "error": error or "",
        "result": result or {},
        "started_at": job.started_at.isoformat() if job.started_at else "",
        "finished_at": utcnow().isoformat(),
    })
    job.attempt_history = json.dumps(history, separators=(",", ":"))


def enqueue_job(
    db: Session,
    job_type: str,
    payload: dict,
    *,
    label: str,
    paper_id: int | None = None,
    dedupe_key: str | None = None,
    max_attempts: int = JOB_RETRY_LIMIT,
) -> tuple[BackgroundJob, bool]:
    dedupe_key = dedupe_key if dedupe_key is not None else dedupe_key_for_job(job_type, payload)
    if dedupe_key:
        existing = db.query(BackgroundJob).filter(
            BackgroundJob.dedupe_key == dedupe_key,
            BackgroundJob.status.in_(tuple(JOB_STATUS_ACTIVE)),
        ).order_by(BackgroundJob.id.desc()).first()
        if existing:
            if job_type == "add_paper":
                existing_payload = parse_json_field(existing.payload, {})
                merged_collection_ids = normalized_collection_ids(existing_payload)
                for collection_id in normalized_collection_ids(payload):
                    if collection_id not in merged_collection_ids:
                        merged_collection_ids.append(collection_id)
                next_payload = {"url": existing_payload.get("url") or payload.get("url") or ""}
                doi_value = existing_payload.get("doi") or payload.get("doi")
                if doi_value:
                    next_payload["doi"] = doi_value
                if merged_collection_ids:
                    next_payload["collection_ids"] = merged_collection_ids
                if next_payload != existing_payload:
                    existing.payload = json.dumps(next_payload, separators=(",", ":"))
                    existing.updated_at = utcnow()
                    db.commit()
                    db.refresh(existing)
            return existing, False

    now = utcnow()
    job = BackgroundJob(
        job_type=job_type,
        status="queued",
        label=label,
        payload=json.dumps(payload, separators=(",", ":")),
        result="{}",
        attempt_history="[]",
        error="",
        dedupe_key=dedupe_key,
        paper_id=paper_id,
        attempt_count=0,
        max_attempts=max_attempts,
        available_at=now,
        created_at=now,
        updated_at=now,
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    return job, True


def clone_job_for_retry(db: Session, job: BackgroundJob, *, force: bool = False) -> BackgroundJob:
    payload = parse_json_field(job.payload, {})
    dedupe_key = "" if force else job.dedupe_key
    cloned_job, _ = enqueue_job(
        db,
        job.job_type,
        payload,
        label=job.label,
        paper_id=job.paper_id,
        dedupe_key=dedupe_key,
        max_attempts=job.max_attempts or JOB_RETRY_LIMIT,
    )
    return cloned_job


def enqueue_embedding_jobs(db: Session, papers: list[Paper]) -> list[BackgroundJob]:
    if not is_embedding_enabled():
        return []
    jobs: list[BackgroundJob] = []
    target_model = get_embedding_model()
    for paper in papers:
        if paper.abstract_embedding and (paper.embedding_model or "") == target_model:
            continue
        job, created = enqueue_job(
            db,
            "embedding_sync",
            {"paper_id": paper.id, "embedding_model": target_model},
            label=f"Embed {paper.title}",
            paper_id=paper.id,
        )
        if created:
            jobs.append(job)
    return jobs


def enqueue_citation_jobs(db: Session, papers: list[Paper]) -> list[BackgroundJob]:
    jobs: list[BackgroundJob] = []
    for paper in papers:
        if not citation_lookup_for_paper(paper):
            continue
        job, created = enqueue_job(
            db,
            "citation_refresh",
            {"paper_id": paper.id},
            label=f"Refresh citations for {paper.title}",
            paper_id=paper.id,
        )
        if created:
            jobs.append(job)
    return jobs


def next_retry_delay_seconds(attempt_count: int) -> int:
    return min(60 * (2 ** max(0, attempt_count - 1)), 6 * 3600)


def reset_running_jobs():
    db = SessionLocal()
    try:
        jobs = db.query(BackgroundJob).filter(BackgroundJob.status == "running").all()
        now = utcnow()
        for job in jobs:
            job.status = "queued"
            job.started_at = None
            job.available_at = now
            job.updated_at = now
        if jobs:
            db.commit()
    finally:
        db.close()


async def process_add_paper_job(db: Session, payload: dict) -> dict:
    url = (payload.get("url") or "").strip()
    doi = extract_doi(payload.get("doi")) or extract_doi(url)
    collection_ids = normalized_collection_ids(payload)
    arxiv_id = extract_arxiv_id(url)
    if not arxiv_id and not doi:
        raise ValueError("Could not parse arXiv ID or DOI from input")

    existing = None
    if arxiv_id:
        existing = db.query(Paper).filter(Paper.arxiv_id == arxiv_id).first()
        if not existing and doi:
            existing = db.query(Paper).filter(Paper.doi == doi).first()
    elif doi:
        existing = db.query(Paper).filter(Paper.doi == doi).first()
    if existing:
        if doi and not existing.doi:
            existing.doi = doi
            db.commit()
            db.refresh(existing)
        collections = assign_paper_to_collections(db, existing, collection_ids)
        clear_semantic_cache(db)
        return {
            "created": False,
            "paper_id": existing.id,
            "arxiv_id": existing.arxiv_id,
            "doi": existing.doi or "",
            "source_type": existing.source_type or "arxiv",
            "title": existing.title,
            "collection_ids": [collection.id for collection in collections],
        }

    if arxiv_id:
        meta = await fetch_paper(arxiv_id, include_citation_count=False)
        if doi:
            meta["doi"] = doi
    else:
        meta = await fetch_paper_by_doi(doi, source_url=url, include_citation_count=False)
    paper = Paper(**meta)
    db.add(paper)
    db.commit()
    db.refresh(paper)
    collections = assign_paper_to_collections(db, paper, collection_ids)
    clear_semantic_cache(db)
    citation_jobs = enqueue_citation_jobs(db, [paper])
    embedding_jobs = enqueue_embedding_jobs(db, [paper])
    return {
        "created": True,
        "paper_id": paper.id,
        "arxiv_id": paper.arxiv_id,
        "doi": paper.doi or "",
        "source_type": paper.source_type or "arxiv",
        "title": paper.title,
        "collection_ids": [collection.id for collection in collections],
        "citation_job_ids": [item.id for item in citation_jobs],
        "embedding_job_ids": [item.id for item in embedding_jobs],
    }


async def process_citation_job(db: Session, payload: dict) -> dict:
    paper_id = payload.get("paper_id")
    paper = db.query(Paper).filter(Paper.id == paper_id).first()
    if not paper:
        raise ValueError("Paper not found")

    previous = paper.citation_count or 0
    lookup = citation_lookup_for_paper(paper)
    if not lookup:
        raise ValueError("Paper has no arXiv ID or DOI for citation lookup")
    lookup_type, identifier = lookup
    citation_count = (
        await fetch_citation_count_for_doi(identifier)
        if lookup_type == "doi"
        else await fetch_citation_count_for_arxiv(identifier)
    )
    paper.citation_count = citation_count
    paper.citation_last_refreshed = utcnow()
    paper.citation_refresh_error = ""
    paper.citation_source = "Semantic Scholar"
    db.commit()
    clear_semantic_cache(db)
    return {
        "paper_id": paper.id,
        "title": paper.title,
        "arxiv_id": paper.arxiv_id,
        "doi": paper.doi or "",
        "source_type": paper.source_type or "arxiv",
        "previous_citations": previous,
        "citation_count": citation_count,
        "changed": previous != citation_count,
    }


async def process_embedding_job(db: Session, payload: dict) -> dict:
    paper_id = payload.get("paper_id")
    paper = db.query(Paper).filter(Paper.id == paper_id).first()
    if not paper:
        raise ValueError("Paper not found")
    if not is_embedding_enabled():
        raise ValueError("Embeddings are not configured. Set OPENROUTER_API_KEY to enable semantic similarity.")

    target_model = get_embedding_model()
    if paper.abstract_embedding and (paper.embedding_model or "") == target_model:
        return {"paper_id": paper.id, "title": paper.title, "embedding_model": target_model, "changed": False}

    model, vectors = await embed_texts([paper.abstract])
    paper.abstract_embedding = serialize_embedding(vectors[0])
    paper.embedding_model = model
    db.commit()
    clear_semantic_cache(db)
    return {"paper_id": paper.id, "title": paper.title, "embedding_model": model, "changed": True}


async def run_job(job: BackgroundJob, db: Session, payload: dict) -> dict:
    timeout = JOB_TIMEOUT_SECONDS.get(job.job_type, 120.0)
    if job.job_type == "add_paper":
        coroutine = process_add_paper_job(db, payload)
    elif job.job_type == "citation_refresh":
        coroutine = process_citation_job(db, payload)
    elif job.job_type == "embedding_sync":
        coroutine = process_embedding_job(db, payload)
    else:
        raise ValueError(f"Unsupported job type: {job.job_type}")
    try:
        return await asyncio.wait_for(coroutine, timeout=timeout)
    except asyncio.TimeoutError as exc:
        raise TimeoutError(f"Job timed out after {int(timeout)}s: {job.job_type}") from exc


async def process_job(job_id: int):
    db = SessionLocal()
    try:
        job = db.query(BackgroundJob).filter(BackgroundJob.id == job_id).first()
        if not job:
            return

        payload = parse_json_field(job.payload, {})
        result = await run_job(job, db, payload)

        if result.get("paper_id") is not None:
            job.paper_id = result["paper_id"]
        job.status = "completed"
        job.result = json.dumps(result, separators=(",", ":"))
        append_job_attempt_history(job, status="completed", result=result)
        job.error = ""
        job.completed_at = utcnow()
        job.updated_at = utcnow()
        db.commit()
    except asyncio.CancelledError:
        db.rollback()
        job = db.query(BackgroundJob).filter(BackgroundJob.id == job_id).first()
        if job is not None:
            job.status = "queued"
            job.started_at = None
            job.completed_at = None
            job.available_at = utcnow()
            job.updated_at = utcnow()
            job.attempt_count = max((job.attempt_count or 1) - 1, 0)
            db.commit()
        raise
    except Exception as exc:
        db.rollback()
        job = db.query(BackgroundJob).filter(BackgroundJob.id == job_id).first()
        if job is None:
            return
        append_job_attempt_history(job, status="failed", error=str(exc))
        job.error = str(exc)
        job.updated_at = utcnow()
        job.started_at = None
        if (job.attempt_count or 0) < job.max_attempts:
            job.status = "retry_wait"
            job.available_at = utcnow() + timedelta(seconds=next_retry_delay_seconds(job.attempt_count or 1))
        else:
            job.status = "failed"
            job.completed_at = utcnow()
        db.commit()
    finally:
        db.close()


async def job_worker_loop():
    while True:
        job_id = None
        db = SessionLocal()
        try:
            now = utcnow()
            job = db.query(BackgroundJob).filter(
                BackgroundJob.status.in_(("queued", "retry_wait")),
                BackgroundJob.available_at <= now,
            ).order_by(BackgroundJob.available_at.asc(), BackgroundJob.id.asc()).first()
            if job:
                job.status = "running"
                job.started_at = now
                job.updated_at = now
                job.attempt_count = (job.attempt_count or 0) + 1
                db.commit()
                job_id = job.id
        finally:
            db.close()

        if job_id is None:
            await asyncio.sleep(JOB_POLL_INTERVAL_SECONDS)
            continue

        await process_job(job_id)


@app.on_event("startup")
async def start_job_worker():
    global job_worker_task
    reset_running_jobs()
    if job_worker_task is None or job_worker_task.done():
        job_worker_task = asyncio.create_task(job_worker_loop())


@app.on_event("shutdown")
async def stop_job_worker():
    global job_worker_task
    if job_worker_task is not None:
        job_worker_task.cancel()
        try:
            await job_worker_task
        except asyncio.CancelledError:
            pass
        job_worker_task = None

# ---------- Schemas ----------

class AddPaperRequest(BaseModel):
    url: str = ""
    doi: Optional[str] = None
    collection_id: Optional[int] = None

class UpdatePaperRequest(BaseModel):
    read: Optional[bool] = None
    notes: Optional[str] = None
    note_doc: Optional[Any] = None
    url: Optional[str] = None
    pdf_url: Optional[str] = None
    tag_ids: Optional[list[int]] = None
    citation_count: Optional[int] = None
    citation_source: Optional[str] = None

class CreateTagRequest(BaseModel):
    name: str
    color: str = "#6366f1"

class UpdateTagRequest(BaseModel):
    name: Optional[str] = None
    color: Optional[str] = None

class CreateCollectionRequest(BaseModel):
    name: str
    color: str = "#6366f1"
    parent_id: Optional[int] = None

class UpdateCollectionRequest(BaseModel):
    name: Optional[str] = None
    color: Optional[str] = None
    parent_id: Optional[int] = None


class CreateCollectionTopicRequest(BaseModel):
    name: str
    color: str = "#2f6c4f"
    description: str = ""
    parent_id: Optional[int] = None
    sort_order: Optional[int] = None


class UpdateCollectionTopicRequest(BaseModel):
    name: Optional[str] = None
    color: Optional[str] = None
    description: Optional[str] = None
    parent_id: Optional[int] = None
    sort_order: Optional[int] = None


class NoteBlockAnnotationRequest(BaseModel):
    block_id: str
    topic_ids: list[int] = []
    excerpt: Optional[str] = None


class ReplaceNoteTopicAnnotationsRequest(BaseModel):
    collection_id: int
    annotations: list[NoteBlockAnnotationRequest] = []


class RefreshRequest(BaseModel):
    paper_ids: Optional[list[int]] = None


class GraphRequest(BaseModel):
    paper_ids: list[int]
    selected_id: Optional[int] = None
    collection_id: Optional[int] = None


class UpdateGraphManualYRequest(BaseModel):
    paper_id: int
    collection_id: Optional[int] = None
    manual_y: Optional[float] = None


class CreateRelationTypeRequest(BaseModel):
    name: str
    color: Optional[str] = None


class CreatePaperRelationRequest(BaseModel):
    relation_type_id: int
    target_paper_id: int
    description: Optional[str] = None


class UpdatePaperRelationRequest(BaseModel):
    description: Optional[str] = None


class ClusterRequest(BaseModel):
    paper_ids: list[int] = []
    k: Optional[int] = None


class BibTeXExportRequest(BaseModel):
    paper_ids: list[int] = []
    collection_id: Optional[int] = None


# ---------- Helpers ----------

RELATION_TYPE_COLORS = [
    "#b5513b",
    "#2f8f56",
    "#10688e",
    "#8f5c1d",
    "#9a4e7c",
    "#5f6ab8",
    "#5f7f28",
    "#8d4450",
]


def normalize_color(value: str | None) -> str | None:
    if not value:
        return None
    raw = value.strip()
    if len(raw) == 7 and raw.startswith("#"):
        return raw.lower()
    return None


def default_relation_type_color(name: str, existing_count: int) -> str:
    if not name:
        return RELATION_TYPE_COLORS[existing_count % len(RELATION_TYPE_COLORS)]
    index = sum(ord(ch) for ch in name) % len(RELATION_TYPE_COLORS)
    return RELATION_TYPE_COLORS[(existing_count + index) % len(RELATION_TYPE_COLORS)]


def relation_type_to_dict(relation_type: RelationType) -> dict:
    return {
        "id": relation_type.id,
        "name": relation_type.name,
        "color": relation_type.color,
    }


def normalize_relation_description(value: str | None) -> str:
    if not value:
        return ""
    return value.strip()


def related_groups_for_paper(paper: Paper) -> list[dict]:
    grouped: dict[int, dict] = {}

    def add_relation(rel_type, other_paper, relation_id, created_at, direction: str, description: str):
        if rel_type.id not in grouped:
            grouped[rel_type.id] = {**relation_type_to_dict(rel_type), "relations": []}
        grouped[rel_type.id]["relations"].append({
            "id": relation_id,
            "paper": {
                "id": other_paper.id,
                "arxiv_id": other_paper.arxiv_id,
                "doi": other_paper.doi or "",
                "source_type": other_paper.source_type or "arxiv",
                "title": other_paper.title,
                "authors": other_paper.authors or [],
                "published_date": other_paper.published_date or "",
                "citation_count": other_paper.citation_count or 0,
            },
            "direction": direction,
            "description": description or "",
            "created_at": created_at.isoformat() if created_at else "",
        })

    for rel in sorted(paper.outgoing_relations,
                      key=lambda r: (r.relation_type.name.lower(), r.target_paper.title.lower(), r.id)):
        add_relation(rel.relation_type, rel.target_paper, rel.id, rel.created_at, "outgoing", rel.description or "")

    for rel in sorted(paper.incoming_relations,
                      key=lambda r: (r.relation_type.name.lower(), r.source_paper.title.lower(), r.id)):
        add_relation(rel.relation_type, rel.source_paper, rel.id, rel.created_at, "incoming", rel.description or "")

    return list(grouped.values())


def paper_summary_dict(p: Paper) -> dict:
    return {
        "id": p.id,
        "arxiv_id": p.arxiv_id,
        "doi": p.doi or "",
        "source_type": p.source_type or "arxiv",
        "title": p.title,
        "authors": p.authors or [],
        "published_date": p.published_date or "",
        "added_date": p.added_date.isoformat() if p.added_date else "",
        "url": p.url or "",
        "pdf_url": p.pdf_url or "",
        "citation_count": p.citation_count or 0,
        "tags": [{"id": t.id, "name": t.name, "color": t.color} for t in p.tags],
    }


def paper_to_dict(p: Paper) -> dict:
    note_doc = normalize_note_doc(p.note_doc, p.notes)
    return {
        "id": p.id,
        "arxiv_id": p.arxiv_id,
        "doi": p.doi or "",
        "source_type": p.source_type or "arxiv",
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
        "note_doc": note_doc,
        "added_date": p.added_date.isoformat() if p.added_date else "",
        "tags": [{"id": t.id, "name": t.name, "color": t.color} for t in p.tags],
        "collections": [{"id": c.id, "name": c.name, "color": c.color} for c in p.collections],
        "related_groups": related_groups_for_paper(p),
        "relation_types": list({
            rt.id: {"id": rt.id, "name": rt.name, "color": rt.color}
            for rel in (*p.outgoing_relations, *p.incoming_relations)
            for rt in [rel.relation_type]
        }.values()),
        "note_annotations": [],
    }

def collection_to_dict(c: Collection) -> dict:
    return {
        "id": c.id,
        "name": c.name,
        "color": c.color,
        "parent_id": c.parent_id,
    }


def topic_to_dict(topic: CollectionTopic) -> dict:
    return {
        "id": topic.id,
        "collection_id": topic.collection_id,
        "name": topic.name,
        "color": topic.color,
        "description": topic.description or "",
        "parent_id": topic.parent_id,
        "sort_order": topic.sort_order or 0,
    }


def annotation_to_dict(annotation: NoteTopicAnnotation) -> dict:
    return {
        "id": annotation.id,
        "paper_id": annotation.paper_id,
        "collection_id": annotation.collection_id,
        "topic_id": annotation.topic_id,
        "block_id": annotation.block_id,
        "excerpt": annotation.excerpt or "",
        "topic": topic_to_dict(annotation.topic) if annotation.topic else None,
    }


def load_survey_topics_by_paper(db: Session, paper_ids: list[int], collection_id: int | None) -> dict[int, list[dict]]:
    if not paper_ids or collection_id is None:
        return {}
    rows = db.query(NoteTopicAnnotation).filter(
        NoteTopicAnnotation.paper_id.in_(paper_ids),
        NoteTopicAnnotation.collection_id == collection_id,
    ).all()
    grouped: dict[int, dict[int, dict]] = {}
    for row in rows:
        grouped.setdefault(row.paper_id, {})
        grouped[row.paper_id][row.topic_id] = topic_to_dict(row.topic)
    return {paper_id: list(topics.values()) for paper_id, topics in grouped.items()}


def load_topic_matches_by_paper(
    db: Session,
    paper_ids: list[int],
    collection_id: int | None,
    topic_id: int | None,
) -> dict[int, list[dict]]:
    if not paper_ids or collection_id is None or topic_id is None:
        return {}
    rows = db.query(NoteTopicAnnotation).filter(
        NoteTopicAnnotation.paper_id.in_(paper_ids),
        NoteTopicAnnotation.collection_id == collection_id,
        NoteTopicAnnotation.topic_id == topic_id,
    ).order_by(NoteTopicAnnotation.paper_id, NoteTopicAnnotation.id).all()
    grouped: dict[int, list[dict]] = {}
    for row in rows:
        grouped.setdefault(row.paper_id, []).append({
            "id": row.id,
            "block_id": row.block_id,
            "excerpt": row.excerpt or "",
            "topic": topic_to_dict(row.topic),
        })
    return grouped


def load_note_annotations_by_paper(
    db: Session,
    paper_ids: list[int],
    collection_id: int | None,
) -> dict[int, list[dict]]:
    if not paper_ids or collection_id is None:
        return {}
    rows = db.query(NoteTopicAnnotation).filter(
        NoteTopicAnnotation.paper_id.in_(paper_ids),
        NoteTopicAnnotation.collection_id == collection_id,
    ).order_by(NoteTopicAnnotation.paper_id, NoteTopicAnnotation.block_id, NoteTopicAnnotation.id).all()
    grouped: dict[int, list[dict]] = {}
    for row in rows:
        grouped.setdefault(row.paper_id, []).append({
            "id": row.id,
            "block_id": row.block_id,
            "excerpt": row.excerpt or "",
            "topic": topic_to_dict(row.topic),
        })
    return grouped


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


def cache_get(db: Session, key: str):
    now = datetime.utcnow()
    entry = db.query(SemanticCacheEntry).filter(SemanticCacheEntry.key == key).first()
    if not entry:
        return None
    if entry.expires_at <= now:
        db.delete(entry)
        db.commit()
        return None
    return json.loads(entry.value)


def cache_set(db: Session, key: str, value):
    expires_at = datetime.utcnow() + timedelta(seconds=SEMANTIC_CACHE_TTL_SECONDS)
    payload = json.dumps(value, separators=(",", ":"))
    entry = db.query(SemanticCacheEntry).filter(SemanticCacheEntry.key == key).first()
    if entry:
        entry.value = payload
        entry.expires_at = expires_at
        entry.updated_at = datetime.utcnow()
    else:
        db.add(SemanticCacheEntry(
            key=key,
            value=payload,
            expires_at=expires_at,
            updated_at=datetime.utcnow(),
        ))
    db.commit()
    return value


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


# ---------- Papers ----------

@app.get("/api/papers")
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


@app.post("/api/papers")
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


@app.get("/api/papers/{paper_id}")
def get_paper(paper_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Paper not found")
    return paper_to_dict(p)


@app.post("/api/exports/biblatex")
def export_biblatex(req: BibTeXExportRequest, db: Session = Depends(get_db)):
    paper_ids = [paper_id for paper_id in req.paper_ids if paper_id is not None]
    filename = "papers-selection.bib"

    if paper_ids:
        paper_rows = db.query(Paper).filter(Paper.id.in_(paper_ids)).all()
        paper_by_id = {paper.id: paper for paper in paper_rows}
        papers = [paper_by_id[paper_id] for paper_id in paper_ids if paper_id in paper_by_id]
        if not papers:
            raise HTTPException(status_code=404, detail="No papers found to export")
    elif req.collection_id is not None:
        collection = db.query(Collection).filter(Collection.id == req.collection_id).first()
        if not collection:
            raise HTTPException(status_code=404, detail="Collection not found")
        papers = (
            db.query(Paper)
            .filter(Paper.collections.any(Collection.id == collection.id))
            .order_by(Paper.added_date.desc())
            .all()
        )
        filename = biblatex_filename(collection.name)
    else:
        raise HTTPException(status_code=400, detail="Select papers or a collection to export")

    return {
        "filename": filename,
        "mime_type": "application/x-bibtex;charset=utf-8",
        "content": format_bibtex_export(papers),
        "count": len(papers),
    }


@app.patch("/api/papers/{paper_id}")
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


@app.delete("/api/papers/{paper_id}")
def delete_paper(paper_id: int, db: Session = Depends(get_db)):
    p = db.query(Paper).filter(Paper.id == paper_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Paper not found")
    db.query(NoteTopicAnnotation).filter(NoteTopicAnnotation.paper_id == paper_id).delete()
    db.delete(p)
    db.commit()
    clear_semantic_cache(db)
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
        clear_semantic_cache(db)
    return paper_to_dict(p)


@app.delete("/api/papers/{paper_id}/collections/{collection_id}")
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


@app.get("/api/relation-types")
def list_relation_types(db: Session = Depends(get_db)):
    relation_types = db.query(RelationType).order_by(func.lower(RelationType.name), RelationType.id).all()
    return [relation_type_to_dict(relation_type) for relation_type in relation_types]


@app.post("/api/relation-types")
def create_relation_type(req: CreateRelationTypeRequest, db: Session = Depends(get_db)):
    name = req.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Relation type name cannot be empty")

    existing = db.query(RelationType).filter(func.lower(RelationType.name) == name.lower()).first()
    if existing:
        return relation_type_to_dict(existing)

    color = normalize_color(req.color)
    relation_type = RelationType(
        name=name,
        color=color or default_relation_type_color(name, db.query(RelationType).count()),
    )
    db.add(relation_type)
    db.commit()
    db.refresh(relation_type)
    clear_semantic_cache(db)
    return relation_type_to_dict(relation_type)


class UpdateRelationTypeRequest(BaseModel):
    name: Optional[str] = None
    color: Optional[str] = None


@app.patch("/api/relation-types/{relation_type_id}")
def update_relation_type(relation_type_id: int, req: UpdateRelationTypeRequest, db: Session = Depends(get_db)):
    rt = db.query(RelationType).filter(RelationType.id == relation_type_id).first()
    if not rt:
        raise HTTPException(status_code=404, detail="Relation type not found")
    if req.name is not None:
        name = req.name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="Name cannot be empty")
        existing = db.query(RelationType).filter(
            func.lower(RelationType.name) == name.lower(), RelationType.id != relation_type_id
        ).first()
        if existing:
            raise HTTPException(status_code=409, detail="A relation type with that name already exists")
        rt.name = name
    if req.color is not None:
        rt.color = normalize_color(req.color) or rt.color
    db.commit()
    db.refresh(rt)
    clear_semantic_cache(db)
    return relation_type_to_dict(rt)


@app.delete("/api/relation-types/{relation_type_id}")
def delete_relation_type(relation_type_id: int, db: Session = Depends(get_db)):
    rt = db.query(RelationType).filter(RelationType.id == relation_type_id).first()
    if not rt:
        raise HTTPException(status_code=404, detail="Relation type not found")
    db.delete(rt)
    db.commit()
    clear_semantic_cache(db)
    return {"ok": True}


@app.get("/api/papers/{paper_id}/relations")
def list_paper_relations(paper_id: int, db: Session = Depends(get_db)):
    paper = db.query(Paper).filter(Paper.id == paper_id).first()
    if not paper:
        raise HTTPException(status_code=404, detail="Paper not found")
    return related_groups_for_paper(paper)


@app.post("/api/papers/{paper_id}/relations")
def create_paper_relation(paper_id: int, req: CreatePaperRelationRequest, db: Session = Depends(get_db)):
    source = db.query(Paper).filter(Paper.id == paper_id).first()
    target = db.query(Paper).filter(Paper.id == req.target_paper_id).first()
    relation_type = db.query(RelationType).filter(RelationType.id == req.relation_type_id).first()
    if not source or not target or not relation_type:
        raise HTTPException(status_code=404, detail="Paper or relation type not found")
    if source.id == target.id:
        raise HTTPException(status_code=400, detail="A paper cannot relate to itself")

    existing = db.query(PaperRelation).filter(
        PaperRelation.source_paper_id == source.id,
        PaperRelation.target_paper_id == target.id,
        PaperRelation.relation_type_id == relation_type.id,
    ).first()
    if existing:
        db.refresh(source)
        return {"paper": paper_to_dict(source), "created": False}

    relation = PaperRelation(
        source_paper_id=source.id,
        target_paper_id=target.id,
        relation_type_id=relation_type.id,
        description=normalize_relation_description(req.description),
    )
    db.add(relation)
    db.commit()
    db.refresh(source)
    clear_semantic_cache(db)
    return {"paper": paper_to_dict(source), "created": True}


@app.patch("/api/papers/{paper_id}/relations/{relation_id}")
def update_paper_relation(paper_id: int, relation_id: int, req: UpdatePaperRelationRequest, db: Session = Depends(get_db)):
    paper = db.query(Paper).filter(Paper.id == paper_id).first()
    relation = db.query(PaperRelation).filter(
        PaperRelation.id == relation_id,
        or_(PaperRelation.source_paper_id == paper_id, PaperRelation.target_paper_id == paper_id),
    ).first()
    if not paper or not relation:
        raise HTTPException(status_code=404, detail="Relation not found")

    if req.description is not None:
        relation.description = normalize_relation_description(req.description)

    db.add(relation)
    db.commit()
    db.refresh(paper)
    clear_semantic_cache(db)
    return paper_to_dict(paper)


@app.delete("/api/papers/{paper_id}/relations/{relation_id}")
def delete_paper_relation(paper_id: int, relation_id: int, db: Session = Depends(get_db)):
    paper = db.query(Paper).filter(Paper.id == paper_id).first()
    relation = db.query(PaperRelation).filter(
        PaperRelation.id == relation_id,
        or_(PaperRelation.source_paper_id == paper_id, PaperRelation.target_paper_id == paper_id),
    ).first()
    if not paper or not relation:
        raise HTTPException(status_code=404, detail="Relation not found")
    db.delete(relation)
    db.commit()
    db.refresh(paper)
    clear_semantic_cache(db)
    return paper_to_dict(paper)


@app.get("/api/papers/{paper_id}/similar")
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


@app.get("/api/papers/{paper_id}/graph")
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


@app.post("/api/graph")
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


@app.patch("/api/graph/manual-y")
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


@app.post("/api/cluster")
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

    # Compute per-cluster stats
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


# ---------- BibTeX import ----------

@app.post("/api/papers/import")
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


@app.post("/api/papers/refresh-metadata")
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


@app.get("/api/jobs")
def list_jobs(limit: int = Query(120, ge=1, le=500), db: Session = Depends(get_db)):
    jobs = db.query(BackgroundJob).order_by(BackgroundJob.created_at.desc(), BackgroundJob.id.desc()).limit(limit).all()
    return {"jobs": [job_to_dict(job) for job in jobs]}


@app.get("/api/jobs/{job_id}")
def get_job(job_id: int, db: Session = Depends(get_db)):
    job = db.query(BackgroundJob).filter(BackgroundJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job_to_dict(job)


@app.post("/api/jobs/{job_id}/retry")
def retry_job(job_id: int, force: bool = Query(False), db: Session = Depends(get_db)):
    job = db.query(BackgroundJob).filter(BackgroundJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if force:
        cloned_job = clone_job_for_retry(db, job, force=True)
        return job_to_dict(cloned_job)

    if job.status != "failed":
        raise HTTPException(status_code=400, detail="Only failed jobs can be retried directly. Use force retry to enqueue a fresh copy.")

    job.status = "queued"
    job.error = ""
    job.attempt_count = 0
    job.started_at = None
    job.completed_at = None
    job.result = "{}"
    job.available_at = utcnow()
    job.updated_at = utcnow()
    db.commit()
    db.refresh(job)
    return job_to_dict(job)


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
    clear_semantic_cache(db)
    return {"id": tag.id, "name": tag.name, "color": tag.color}


@app.patch("/api/tags/{tag_id}")
def update_tag(tag_id: int, req: UpdateTagRequest, db: Session = Depends(get_db)):
    tag = db.query(Tag).filter(Tag.id == tag_id).first()
    if not tag:
        raise HTTPException(status_code=404, detail="Tag not found")
    if req.name is not None:
        existing = db.query(Tag).filter(func.lower(Tag.name) == req.name.lower(), Tag.id != tag_id).first()
        if existing:
            raise HTTPException(status_code=409, detail="A tag with that name already exists")
        tag.name = req.name
    if req.color is not None:
        tag.color = req.color
    db.commit()
    db.refresh(tag)
    clear_semantic_cache(db)
    return {"id": tag.id, "name": tag.name, "color": tag.color}


@app.delete("/api/tags/{tag_id}")
def delete_tag(tag_id: int, db: Session = Depends(get_db)):
    tag = db.query(Tag).filter(Tag.id == tag_id).first()
    if not tag:
        raise HTTPException(status_code=404, detail="Tag not found")
    db.delete(tag)
    db.commit()
    clear_semantic_cache(db)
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
    clear_semantic_cache(db)
    return collection_to_dict(col)


@app.get("/api/collections/{col_id}/topics")
def list_collection_topics(col_id: int, db: Session = Depends(get_db)):
    collection = db.query(Collection).filter(Collection.id == col_id).first()
    if not collection:
        raise HTTPException(status_code=404, detail="Collection not found")
    topics = db.query(CollectionTopic).filter(
        CollectionTopic.collection_id == col_id,
    ).order_by(CollectionTopic.sort_order, func.lower(CollectionTopic.name), CollectionTopic.id).all()
    return [topic_to_dict(topic) for topic in topics]


@app.post("/api/collections/{col_id}/topics")
def create_collection_topic(col_id: int, req: CreateCollectionTopicRequest, db: Session = Depends(get_db)):
    collection = db.query(Collection).filter(Collection.id == col_id).first()
    if not collection:
        raise HTTPException(status_code=404, detail="Collection not found")
    name = req.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Survey topic name cannot be empty")
    existing = db.query(CollectionTopic).filter(
        CollectionTopic.collection_id == col_id,
        func.lower(CollectionTopic.name) == name.lower(),
    ).first()
    if existing:
        return topic_to_dict(existing)
    parent_id = req.parent_id
    if parent_id is not None:
        parent = db.query(CollectionTopic).filter(
            CollectionTopic.id == parent_id,
            CollectionTopic.collection_id == col_id,
        ).first()
        if not parent:
            raise HTTPException(status_code=400, detail="Parent topic not found")
    topic = CollectionTopic(
        collection_id=col_id,
        name=name,
        color=normalize_color(req.color) or default_relation_type_color(name, db.query(CollectionTopic).filter(CollectionTopic.collection_id == col_id).count()),
        description=req.description.strip(),
        parent_id=parent_id,
        sort_order=req.sort_order if req.sort_order is not None else db.query(CollectionTopic).filter(CollectionTopic.collection_id == col_id).count(),
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )
    db.add(topic)
    db.commit()
    db.refresh(topic)
    clear_semantic_cache(db)
    return topic_to_dict(topic)


@app.patch("/api/collections/{col_id}/topics/{topic_id}")
def update_collection_topic(col_id: int, topic_id: int, req: UpdateCollectionTopicRequest, db: Session = Depends(get_db)):
    topic = db.query(CollectionTopic).filter(
        CollectionTopic.id == topic_id,
        CollectionTopic.collection_id == col_id,
    ).first()
    if not topic:
        raise HTTPException(status_code=404, detail="Survey topic not found")
    if req.name is not None:
        name = req.name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="Survey topic name cannot be empty")
        existing = db.query(CollectionTopic).filter(
            CollectionTopic.collection_id == col_id,
            func.lower(CollectionTopic.name) == name.lower(),
            CollectionTopic.id != topic_id,
        ).first()
        if existing:
            raise HTTPException(status_code=409, detail="A survey topic with that name already exists")
        topic.name = name
    if req.color is not None:
        topic.color = normalize_color(req.color) or topic.color
    if req.description is not None:
        topic.description = req.description.strip()
    if req.parent_id is not None:
        if req.parent_id == 0:
            topic.parent_id = None
        else:
            if req.parent_id == topic_id:
                raise HTTPException(status_code=400, detail="Topic cannot be its own parent")
            parent = db.query(CollectionTopic).filter(
                CollectionTopic.id == req.parent_id,
                CollectionTopic.collection_id == col_id,
            ).first()
            if not parent:
                raise HTTPException(status_code=400, detail="Parent topic not found")
            topic.parent_id = parent.id
    if req.sort_order is not None:
        topic.sort_order = req.sort_order
    topic.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(topic)
    clear_semantic_cache(db)
    return topic_to_dict(topic)


@app.delete("/api/collections/{col_id}/topics/{topic_id}")
def delete_collection_topic(col_id: int, topic_id: int, db: Session = Depends(get_db)):
    topic = db.query(CollectionTopic).filter(
        CollectionTopic.id == topic_id,
        CollectionTopic.collection_id == col_id,
    ).first()
    if not topic:
        raise HTTPException(status_code=404, detail="Survey topic not found")
    db.query(NoteTopicAnnotation).filter(NoteTopicAnnotation.topic_id == topic_id).delete()
    db.query(CollectionTopic).filter(CollectionTopic.parent_id == topic_id).update({CollectionTopic.parent_id: None})
    db.delete(topic)
    db.commit()
    clear_semantic_cache(db)
    return {"ok": True}


@app.get("/api/papers/{paper_id}/note-topic-annotations")
def list_note_topic_annotations(
    paper_id: int,
    collection_id: int = Query(...),
    db: Session = Depends(get_db),
):
    paper = db.query(Paper).filter(Paper.id == paper_id).first()
    collection = db.query(Collection).filter(Collection.id == collection_id).first()
    if not paper or not collection:
        raise HTTPException(status_code=404, detail="Paper or collection not found")
    if collection not in paper.collections:
        raise HTTPException(status_code=400, detail="Paper is not part of the selected collection")
    annotations = db.query(NoteTopicAnnotation).filter(
        NoteTopicAnnotation.paper_id == paper_id,
        NoteTopicAnnotation.collection_id == collection_id,
    ).order_by(NoteTopicAnnotation.block_id, NoteTopicAnnotation.id).all()
    return [annotation_to_dict(annotation) for annotation in annotations]


@app.put("/api/papers/{paper_id}/note-topic-annotations")
def replace_note_topic_annotations(
    paper_id: int,
    req: ReplaceNoteTopicAnnotationsRequest,
    db: Session = Depends(get_db),
):
    paper = db.query(Paper).filter(Paper.id == paper_id).first()
    collection = db.query(Collection).filter(Collection.id == req.collection_id).first()
    if not paper or not collection:
        raise HTTPException(status_code=404, detail="Paper or collection not found")
    if collection not in paper.collections:
        raise HTTPException(status_code=400, detail="Paper is not part of the selected collection")

    requested_topic_ids = {
        int(topic_id)
        for item in req.annotations
        for topic_id in item.topic_ids
        if int(topic_id) > 0
    }
    if requested_topic_ids:
        topics = db.query(CollectionTopic).filter(
            CollectionTopic.collection_id == req.collection_id,
            CollectionTopic.id.in_(requested_topic_ids),
        ).all()
        found_ids = {topic.id for topic in topics}
        missing = requested_topic_ids - found_ids
        if missing:
            raise HTTPException(status_code=400, detail="Survey topic does not belong to this collection")

    db.query(NoteTopicAnnotation).filter(
        NoteTopicAnnotation.paper_id == paper_id,
        NoteTopicAnnotation.collection_id == req.collection_id,
    ).delete()

    now = datetime.utcnow()
    for item in req.annotations:
        block_id = item.block_id.strip()
        if not block_id:
            continue
        excerpt = excerpt_for_text(item.excerpt)
        seen_topics: set[int] = set()
        for topic_id in item.topic_ids:
            topic_id = int(topic_id)
            if topic_id <= 0 or topic_id in seen_topics:
                continue
            seen_topics.add(topic_id)
            db.add(NoteTopicAnnotation(
                paper_id=paper_id,
                collection_id=req.collection_id,
                topic_id=topic_id,
                block_id=block_id,
                excerpt=excerpt,
                created_at=now,
                updated_at=now,
            ))
    db.commit()
    clear_semantic_cache(db)
    annotations = db.query(NoteTopicAnnotation).filter(
        NoteTopicAnnotation.paper_id == paper_id,
        NoteTopicAnnotation.collection_id == req.collection_id,
    ).order_by(NoteTopicAnnotation.block_id, NoteTopicAnnotation.id).all()
    return [annotation_to_dict(annotation) for annotation in annotations]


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
        new_parent = req.parent_id if req.parent_id != 0 else None
        if new_parent == col_id:
            raise HTTPException(status_code=400, detail="Collection cannot be its own parent")
        if new_parent is not None:
            current = new_parent
            while current is not None:
                parent = db.query(Collection).filter(Collection.id == current).first()
                if parent is None:
                    raise HTTPException(status_code=400, detail="Parent collection not found")
                if parent.id == col_id:
                    raise HTTPException(status_code=400, detail="Circular reference detected")
                current = parent.parent_id
        col.parent_id = new_parent
    db.commit()
    db.refresh(col)
    clear_semantic_cache(db)
    return collection_to_dict(col)


@app.delete("/api/collections/{col_id}")
def delete_collection(col_id: int, db: Session = Depends(get_db)):
    col = db.query(Collection).filter(Collection.id == col_id).first()
    if not col:
        raise HTTPException(status_code=404, detail="Collection not found")
    db.query(GraphNodePosition).filter(GraphNodePosition.collection_id == col_id).delete()
    db.query(NoteTopicAnnotation).filter(NoteTopicAnnotation.collection_id == col_id).delete()
    db.query(CollectionTopic).filter(CollectionTopic.collection_id == col_id).delete()
    db.delete(col)
    db.commit()
    clear_semantic_cache(db)
    return {"ok": True}


# ---------- Static files ----------

static_dir = os.path.join(os.path.dirname(__file__), "..", "static")
assets_dir = os.path.join(static_dir, "assets")
static_root = os.path.abspath(static_dir)

if os.path.isdir(assets_dir):
    app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")


@app.get("/")
def index():
    return FileResponse(os.path.join(static_dir, "index.html"))


@app.get("/{full_path:path}")
def spa_fallback(full_path: str):
    """Catch-all: serve index.html for any non-API path (SPA routing)."""
    requested_path = os.path.abspath(os.path.join(static_root, full_path))
    if requested_path.startswith(f"{static_root}{os.sep}") and os.path.isfile(requested_path):
        return FileResponse(requested_path)
    return FileResponse(os.path.join(static_dir, "index.html"))
