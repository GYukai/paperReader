from __future__ import annotations

import asyncio
import json
from datetime import timedelta

from sqlalchemy.orm import Session

from .arxiv_client import (
    extract_arxiv_id,
    extract_doi,
    fetch_citation_count_for_arxiv,
    fetch_citation_count_for_doi,
    fetch_paper,
    fetch_paper_by_doi,
)
from .database import SessionLocal
from .embeddings import embed_texts, get_embedding_model, is_embedding_enabled, serialize_embedding
from .models import BackgroundJob, Collection, Paper
from .semantic_cache import clear_semantic_cache
from .utils import parse_json_field, utcnow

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


async def start_job_worker():
    global job_worker_task
    reset_running_jobs()
    if job_worker_task is None or job_worker_task.done():
        job_worker_task = asyncio.create_task(job_worker_loop())


async def stop_job_worker():
    global job_worker_task
    if job_worker_task is not None:
        job_worker_task.cancel()
        try:
            await job_worker_task
        except asyncio.CancelledError:
            pass
        job_worker_task = None
