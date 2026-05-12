from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Collection, CollectionTopic, GraphNodePosition, NoteTopicAnnotation, Paper
from ..note_docs import excerpt_for_text
from ..schemas import (
    CreateCollectionRequest,
    CreateCollectionTopicRequest,
    ReplaceNoteTopicAnnotationsRequest,
    UpdateCollectionRequest,
    UpdateCollectionTopicRequest,
)
from ..semantic_cache import clear_semantic_cache
from ..serializers import annotation_to_dict, collection_to_dict, default_relation_type_color, normalize_color, topic_to_dict

router = APIRouter()


@router.get("/api/collections")
def list_collections(db: Session = Depends(get_db)):
    return [collection_to_dict(c) for c in db.query(Collection).order_by(Collection.name).all()]


@router.post("/api/collections")
def create_collection(req: CreateCollectionRequest, db: Session = Depends(get_db)):
    col = Collection(name=req.name, color=req.color, parent_id=req.parent_id)
    db.add(col)
    db.commit()
    db.refresh(col)
    clear_semantic_cache(db)
    return collection_to_dict(col)


@router.get("/api/collections/{col_id}/topics")
def list_collection_topics(col_id: int, db: Session = Depends(get_db)):
    collection = db.query(Collection).filter(Collection.id == col_id).first()
    if not collection:
        raise HTTPException(status_code=404, detail="Collection not found")
    topics = db.query(CollectionTopic).filter(
        CollectionTopic.collection_id == col_id,
    ).order_by(CollectionTopic.sort_order, func.lower(CollectionTopic.name), CollectionTopic.id).all()
    return [topic_to_dict(topic) for topic in topics]


@router.post("/api/collections/{col_id}/topics")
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


@router.patch("/api/collections/{col_id}/topics/{topic_id}")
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


@router.delete("/api/collections/{col_id}/topics/{topic_id}")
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


@router.get("/api/papers/{paper_id}/note-topic-annotations")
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


@router.put("/api/papers/{paper_id}/note-topic-annotations")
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


@router.patch("/api/collections/{col_id}")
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


@router.delete("/api/collections/{col_id}")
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
