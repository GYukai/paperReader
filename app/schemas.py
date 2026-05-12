from __future__ import annotations

from typing import Any, Optional

from pydantic import BaseModel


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


class BatchPapersRequest(BaseModel):
    paper_ids: list[int]
    action: str
    tag_ids: list[int] = []
    collection_id: Optional[int] = None
    read: Optional[bool] = None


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


class UpdateRelationTypeRequest(BaseModel):
    name: Optional[str] = None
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
