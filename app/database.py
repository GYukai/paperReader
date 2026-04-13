from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker, DeclarativeBase

DATABASE_URL = "sqlite:///./papers.db"

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def ensure_schema():
    """Apply lightweight schema upgrades for the local SQLite database."""
    with engine.begin() as conn:
        columns = {row[1] for row in conn.execute(text("PRAGMA table_info(papers)"))}
        if "citation_count" not in columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN citation_count INTEGER DEFAULT 0"))
        if "citation_last_refreshed" not in columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN citation_last_refreshed DATETIME"))
        if "citation_refresh_error" not in columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN citation_refresh_error TEXT DEFAULT ''"))
        if "citation_source" not in columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN citation_source TEXT DEFAULT ''"))
        if "abstract_embedding" not in columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN abstract_embedding TEXT DEFAULT ''"))
        if "embedding_model" not in columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN embedding_model TEXT DEFAULT ''"))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
