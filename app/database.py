import os

from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker, DeclarativeBase

DATABASE_URL = os.getenv("PAPER_READER_DATABASE_URL", "sqlite:///./papers.db")

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def _dedupe_and_index_association_table(conn, table_name: str, left_col: str, right_col: str, index_name: str):
    conn.execute(text(f"""
        DELETE FROM {table_name}
        WHERE rowid NOT IN (
            SELECT MIN(rowid)
            FROM {table_name}
            GROUP BY {left_col}, {right_col}
        )
    """))
    conn.execute(text(f"""
        CREATE UNIQUE INDEX IF NOT EXISTS {index_name}
        ON {table_name} ({left_col}, {right_col})
    """))


def ensure_schema():
    """Apply lightweight schema upgrades for the local SQLite database."""
    with engine.begin() as conn:
        paper_columns = {row[1] for row in conn.execute(text("PRAGMA table_info(papers)"))}
        if "citation_count" not in paper_columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN citation_count INTEGER DEFAULT 0"))
        if "citation_last_refreshed" not in paper_columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN citation_last_refreshed DATETIME"))
        if "citation_refresh_error" not in paper_columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN citation_refresh_error TEXT DEFAULT ''"))
        if "citation_source" not in paper_columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN citation_source TEXT DEFAULT ''"))
        if "abstract_embedding" not in paper_columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN abstract_embedding TEXT DEFAULT ''"))
        if "embedding_model" not in paper_columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN embedding_model TEXT DEFAULT ''"))
        if "doi" not in paper_columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN doi TEXT"))
        conn.execute(text("UPDATE papers SET doi = NULL WHERE doi = ''"))
        if "source_type" not in paper_columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN source_type TEXT DEFAULT 'arxiv'"))
        conn.execute(text("UPDATE papers SET source_type = 'arxiv' WHERE source_type IS NULL OR source_type = ''"))
        conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_papers_doi ON papers (doi)"))
        if "note_doc" not in paper_columns:
            conn.execute(text("ALTER TABLE papers ADD COLUMN note_doc TEXT DEFAULT ''"))

        relation_columns = {row[1] for row in conn.execute(text("PRAGMA table_info(paper_relations)"))}
        if "description" not in relation_columns:
            conn.execute(text("ALTER TABLE paper_relations ADD COLUMN description TEXT DEFAULT ''"))

        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS background_jobs (
                id INTEGER PRIMARY KEY,
                job_type TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'queued',
                label TEXT NOT NULL DEFAULT '',
                payload TEXT NOT NULL DEFAULT '{}',
                result TEXT NOT NULL DEFAULT '{}',
                attempt_history TEXT NOT NULL DEFAULT '[]',
                error TEXT DEFAULT '',
                dedupe_key TEXT,
                paper_id INTEGER,
                attempt_count INTEGER NOT NULL DEFAULT 0,
                max_attempts INTEGER NOT NULL DEFAULT 5,
                available_at DATETIME NOT NULL,
                started_at DATETIME,
                completed_at DATETIME,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL,
                FOREIGN KEY(paper_id) REFERENCES papers(id) ON DELETE SET NULL
            )
        """))
        job_columns = {row[1] for row in conn.execute(text("PRAGMA table_info(background_jobs)"))}
        if "dedupe_key" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN dedupe_key TEXT"))
        if "paper_id" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN paper_id INTEGER"))
        if "attempt_count" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0"))
        if "max_attempts" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 5"))
        if "available_at" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN available_at DATETIME"))
            conn.execute(text("UPDATE background_jobs SET available_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP) WHERE available_at IS NULL"))
        if "started_at" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN started_at DATETIME"))
        if "completed_at" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN completed_at DATETIME"))
        if "created_at" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN created_at DATETIME"))
            conn.execute(text("UPDATE background_jobs SET created_at = COALESCE(updated_at, CURRENT_TIMESTAMP) WHERE created_at IS NULL"))
        if "updated_at" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN updated_at DATETIME"))
            conn.execute(text("UPDATE background_jobs SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL"))
        if "label" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN label TEXT NOT NULL DEFAULT ''"))
        if "result" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN result TEXT NOT NULL DEFAULT '{}'"))
        if "attempt_history" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN attempt_history TEXT NOT NULL DEFAULT '[]'"))
        if "error" not in job_columns:
            conn.execute(text("ALTER TABLE background_jobs ADD COLUMN error TEXT DEFAULT ''"))

        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_background_jobs_status_available_at ON background_jobs (status, available_at)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_background_jobs_dedupe_key ON background_jobs (dedupe_key)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_background_jobs_updated_at ON background_jobs (updated_at)"))

        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS collection_topics (
                id INTEGER PRIMARY KEY,
                collection_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                color TEXT DEFAULT '#2f6c4f',
                description TEXT DEFAULT '',
                parent_id INTEGER,
                sort_order INTEGER DEFAULT 0,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL,
                FOREIGN KEY(collection_id) REFERENCES collections(id) ON DELETE CASCADE,
                FOREIGN KEY(parent_id) REFERENCES collection_topics(id) ON DELETE SET NULL
            )
        """))
        conn.execute(text("""
            CREATE UNIQUE INDEX IF NOT EXISTS ux_collection_topics_collection_id_name
            ON collection_topics (collection_id, name)
        """))
        conn.execute(text("""
            CREATE INDEX IF NOT EXISTS ix_collection_topics_collection_id_sort_order
            ON collection_topics (collection_id, sort_order, name)
        """))

        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS note_topic_annotations (
                id INTEGER PRIMARY KEY,
                paper_id INTEGER NOT NULL,
                collection_id INTEGER NOT NULL,
                topic_id INTEGER NOT NULL,
                block_id TEXT NOT NULL,
                excerpt TEXT DEFAULT '',
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL,
                FOREIGN KEY(paper_id) REFERENCES papers(id) ON DELETE CASCADE,
                FOREIGN KEY(collection_id) REFERENCES collections(id) ON DELETE CASCADE,
                FOREIGN KEY(topic_id) REFERENCES collection_topics(id) ON DELETE CASCADE
            )
        """))
        conn.execute(text("""
            CREATE UNIQUE INDEX IF NOT EXISTS ux_note_topic_annotations_scope
            ON note_topic_annotations (paper_id, collection_id, topic_id, block_id)
        """))
        conn.execute(text("""
            CREATE INDEX IF NOT EXISTS ix_note_topic_annotations_collection_topic
            ON note_topic_annotations (collection_id, topic_id, paper_id)
        """))
        conn.execute(text("""
            CREATE INDEX IF NOT EXISTS ix_note_topic_annotations_paper_collection
            ON note_topic_annotations (paper_id, collection_id)
        """))

        _dedupe_and_index_association_table(conn, "paper_tags", "paper_id", "tag_id", "ux_paper_tags_paper_id_tag_id")
        _dedupe_and_index_association_table(conn, "paper_collections", "paper_id", "collection_id", "ux_paper_collections_paper_id_collection_id")


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
