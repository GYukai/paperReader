from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Paper, PaperRelation, RelationType
from ..schemas import CreatePaperRelationRequest, CreateRelationTypeRequest, UpdatePaperRelationRequest, UpdateRelationTypeRequest
from ..semantic_cache import clear_semantic_cache
from ..serializers import (
    default_relation_type_color,
    normalize_color,
    normalize_relation_description,
    paper_to_dict,
    related_groups_for_paper,
    relation_type_to_dict,
)

router = APIRouter()


@router.get("/api/relation-types")
def list_relation_types(db: Session = Depends(get_db)):
    relation_types = db.query(RelationType).order_by(func.lower(RelationType.name), RelationType.id).all()
    return [relation_type_to_dict(relation_type) for relation_type in relation_types]


@router.post("/api/relation-types")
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


@router.patch("/api/relation-types/{relation_type_id}")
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


@router.delete("/api/relation-types/{relation_type_id}")
def delete_relation_type(relation_type_id: int, db: Session = Depends(get_db)):
    rt = db.query(RelationType).filter(RelationType.id == relation_type_id).first()
    if not rt:
        raise HTTPException(status_code=404, detail="Relation type not found")
    db.delete(rt)
    db.commit()
    clear_semantic_cache(db)
    return {"ok": True}


@router.get("/api/papers/{paper_id}/relations")
def list_paper_relations(paper_id: int, db: Session = Depends(get_db)):
    paper = db.query(Paper).filter(Paper.id == paper_id).first()
    if not paper:
        raise HTTPException(status_code=404, detail="Paper not found")
    return related_groups_for_paper(paper)


@router.post("/api/papers/{paper_id}/relations")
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


@router.patch("/api/papers/{paper_id}/relations/{relation_id}")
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


@router.delete("/api/papers/{paper_id}/relations/{relation_id}")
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
