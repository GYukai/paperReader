from __future__ import annotations

from sqlalchemy.orm import Session

from .models import Collection, CollectionTopic, NoteTopicAnnotation, Paper, PaperRelation, RelationType
from .note_docs import normalize_note_doc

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
