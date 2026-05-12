from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Tag
from ..schemas import CreateTagRequest, UpdateTagRequest
from ..semantic_cache import clear_semantic_cache

router = APIRouter()


@router.get("/api/tags")
def list_tags(db: Session = Depends(get_db)):
    return [{"id": t.id, "name": t.name, "color": t.color} for t in db.query(Tag).order_by(Tag.name).all()]


@router.post("/api/tags")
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


@router.patch("/api/tags/{tag_id}")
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


@router.delete("/api/tags/{tag_id}")
def delete_tag(tag_id: int, db: Session = Depends(get_db)):
    tag = db.query(Tag).filter(Tag.id == tag_id).first()
    if not tag:
        raise HTTPException(status_code=404, detail="Tag not found")
    db.delete(tag)
    db.commit()
    clear_semantic_cache(db)
    return {"ok": True}
