from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from ..database import get_db
from ..jobs import clone_job_for_retry, job_to_dict
from ..models import BackgroundJob
from ..utils import utcnow

router = APIRouter()


@router.get("/api/jobs")
def list_jobs(limit: int = Query(120, ge=1, le=500), db: Session = Depends(get_db)):
    jobs = db.query(BackgroundJob).order_by(BackgroundJob.created_at.desc(), BackgroundJob.id.desc()).limit(limit).all()
    return {"jobs": [job_to_dict(job) for job in jobs]}


@router.get("/api/jobs/{job_id}")
def get_job(job_id: int, db: Session = Depends(get_db)):
    job = db.query(BackgroundJob).filter(BackgroundJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job_to_dict(job)


@router.post("/api/jobs/{job_id}/retry")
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
