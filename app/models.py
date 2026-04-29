from datetime import datetime
from sqlalchemy import Column, Integer, String, Text, Boolean, DateTime, Table, ForeignKey, JSON, Float, UniqueConstraint
from sqlalchemy.orm import relationship, backref
from .database import Base

paper_tags = Table(
    "paper_tags",
    Base.metadata,
    Column("paper_id", Integer, ForeignKey("papers.id", ondelete="CASCADE"), primary_key=True),
    Column("tag_id", Integer, ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True),
)

paper_collections = Table(
    "paper_collections",
    Base.metadata,
    Column("paper_id", Integer, ForeignKey("papers.id", ondelete="CASCADE"), primary_key=True),
    Column("collection_id", Integer, ForeignKey("collections.id", ondelete="CASCADE"), primary_key=True),
)


class Collection(Base):
    __tablename__ = "collections"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    color = Column(String, default="#6366f1")
    parent_id = Column(Integer, ForeignKey("collections.id"), nullable=True)

    children = relationship("Collection", backref=backref("parent", remote_side=[id]), lazy="select")
    papers = relationship("Paper", secondary=paper_collections, back_populates="collections", lazy="select")


class Paper(Base):
    __tablename__ = "papers"

    id = Column(Integer, primary_key=True, index=True)
    arxiv_id = Column(String, unique=True, index=True, nullable=False)
    doi = Column(String, unique=True, index=True, nullable=True)
    source_type = Column(String, default="arxiv")
    title = Column(String, nullable=False)
    authors = Column(JSON, default=list)
    abstract = Column(Text, default="")
    published_date = Column(String, default="")
    url = Column(String, default="")
    pdf_url = Column(String, default="")
    citation_count = Column(Integer, default=0)
    citation_last_refreshed = Column(DateTime, nullable=True)
    citation_refresh_error = Column(Text, default="")
    citation_source = Column(Text, default="")
    abstract_embedding = Column(Text, default="")
    embedding_model = Column(String, default="")
    added_date = Column(DateTime, default=datetime.utcnow)
    read = Column(Boolean, default=False)
    notes = Column(Text, default="")
    note_doc = Column(Text, default="")

    tags = relationship("Tag", secondary=paper_tags, back_populates="papers", lazy="selectin")
    collections = relationship("Collection", secondary=paper_collections, back_populates="papers", lazy="selectin")
    outgoing_relations = relationship(
        "PaperRelation",
        foreign_keys="PaperRelation.source_paper_id",
        back_populates="source_paper",
        cascade="all, delete-orphan",
        lazy="selectin",
    )
    incoming_relations = relationship(
        "PaperRelation",
        foreign_keys="PaperRelation.target_paper_id",
        back_populates="target_paper",
        cascade="all, delete-orphan",
        lazy="selectin",
    )


class Tag(Base):
    __tablename__ = "tags"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False)
    color = Column(String, default="#6366f1")

    papers = relationship("Paper", secondary=paper_tags, back_populates="tags", lazy="select")


class CollectionTopic(Base):
    __tablename__ = "collection_topics"
    __table_args__ = (
        UniqueConstraint("collection_id", "name", name="ux_collection_topics_collection_id_name"),
    )

    id = Column(Integer, primary_key=True, index=True)
    collection_id = Column(Integer, ForeignKey("collections.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String, nullable=False)
    color = Column(String, default="#2f6c4f")
    description = Column(Text, default="")
    parent_id = Column(Integer, ForeignKey("collection_topics.id", ondelete="SET NULL"), nullable=True)
    sort_order = Column(Integer, default=0)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    collection = relationship("Collection", lazy="joined")
    children = relationship("CollectionTopic", backref=backref("parent", remote_side=[id]), lazy="select")
    annotations = relationship("NoteTopicAnnotation", back_populates="topic", cascade="all, delete-orphan", lazy="select")


class NoteTopicAnnotation(Base):
    __tablename__ = "note_topic_annotations"
    __table_args__ = (
        UniqueConstraint("paper_id", "collection_id", "topic_id", "block_id", name="ux_note_topic_annotations_scope"),
    )

    id = Column(Integer, primary_key=True, index=True)
    paper_id = Column(Integer, ForeignKey("papers.id", ondelete="CASCADE"), nullable=False, index=True)
    collection_id = Column(Integer, ForeignKey("collections.id", ondelete="CASCADE"), nullable=False, index=True)
    topic_id = Column(Integer, ForeignKey("collection_topics.id", ondelete="CASCADE"), nullable=False, index=True)
    block_id = Column(String, nullable=False, index=True)
    excerpt = Column(Text, default="")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    paper = relationship("Paper", lazy="joined")
    collection = relationship("Collection", lazy="joined")
    topic = relationship("CollectionTopic", back_populates="annotations", lazy="joined")


class RelationType(Base):
    __tablename__ = "relation_types"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False)
    color = Column(String, default="#2f8f56")
    created_at = Column(DateTime, default=datetime.utcnow)

    relations = relationship("PaperRelation", back_populates="relation_type", cascade="all, delete-orphan", lazy="select")


class PaperRelation(Base):
    __tablename__ = "paper_relations"

    id = Column(Integer, primary_key=True, index=True)
    source_paper_id = Column(Integer, ForeignKey("papers.id", ondelete="CASCADE"), nullable=False, index=True)
    target_paper_id = Column(Integer, ForeignKey("papers.id", ondelete="CASCADE"), nullable=False, index=True)
    relation_type_id = Column(Integer, ForeignKey("relation_types.id", ondelete="CASCADE"), nullable=False, index=True)
    description = Column(Text, default="")
    created_at = Column(DateTime, default=datetime.utcnow)

    source_paper = relationship("Paper", foreign_keys=[source_paper_id], back_populates="outgoing_relations", lazy="joined")
    target_paper = relationship("Paper", foreign_keys=[target_paper_id], back_populates="incoming_relations", lazy="joined")
    relation_type = relationship("RelationType", back_populates="relations", lazy="joined")


class SemanticCacheEntry(Base):
    __tablename__ = "semantic_cache_entries"

    key = Column(String, primary_key=True)
    value = Column(Text, nullable=False)
    expires_at = Column(DateTime, nullable=False, index=True)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class GraphNodePosition(Base):
    __tablename__ = "graph_node_positions"
    __table_args__ = (
        UniqueConstraint("paper_id", "collection_id", name="ux_graph_node_positions_paper_id_collection_id"),
    )

    id = Column(Integer, primary_key=True, index=True)
    paper_id = Column(Integer, ForeignKey("papers.id", ondelete="CASCADE"), nullable=False, index=True)
    collection_id = Column(Integer, nullable=False, default=0, index=True)
    manual_y = Column(Float, nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class BackgroundJob(Base):
    __tablename__ = "background_jobs"

    id = Column(Integer, primary_key=True, index=True)
    job_type = Column(String, nullable=False, index=True)
    status = Column(String, nullable=False, default="queued", index=True)
    label = Column(String, nullable=False, default="")
    payload = Column(Text, nullable=False, default="{}")
    result = Column(Text, nullable=False, default="{}")
    attempt_history = Column(Text, nullable=False, default="[]")
    error = Column(Text, default="")
    dedupe_key = Column(String, nullable=True, index=True)
    paper_id = Column(Integer, ForeignKey("papers.id", ondelete="SET NULL"), nullable=True, index=True)
    attempt_count = Column(Integer, nullable=False, default=0)
    max_attempts = Column(Integer, nullable=False, default=5)
    available_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
    started_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)
