from datetime import datetime
from sqlalchemy import Column, Integer, String, Text, Boolean, DateTime, Table, ForeignKey, JSON
from sqlalchemy.orm import relationship, backref
from .database import Base

paper_tags = Table(
    "paper_tags",
    Base.metadata,
    Column("paper_id", Integer, ForeignKey("papers.id", ondelete="CASCADE")),
    Column("tag_id", Integer, ForeignKey("tags.id", ondelete="CASCADE")),
)

paper_collections = Table(
    "paper_collections",
    Base.metadata,
    Column("paper_id", Integer, ForeignKey("papers.id", ondelete="CASCADE")),
    Column("collection_id", Integer, ForeignKey("collections.id", ondelete="CASCADE")),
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

    tags = relationship("Tag", secondary=paper_tags, back_populates="papers", lazy="selectin")
    collections = relationship("Collection", secondary=paper_collections, back_populates="papers", lazy="selectin")


class Tag(Base):
    __tablename__ = "tags"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False)
    color = Column(String, default="#6366f1")

    papers = relationship("Paper", secondary=paper_tags, back_populates="tags", lazy="select")
