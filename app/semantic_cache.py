from __future__ import annotations

import json
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from .models import SemanticCacheEntry

SEMANTIC_CACHE_TTL_SECONDS = 120.0


def clear_semantic_cache(db: Session):
    db.query(SemanticCacheEntry).delete()
    db.commit()


def cache_get(db: Session, key: str):
    now = datetime.utcnow()
    entry = db.query(SemanticCacheEntry).filter(SemanticCacheEntry.key == key).first()
    if not entry:
        return None
    if entry.expires_at <= now:
        db.delete(entry)
        db.commit()
        return None
    return json.loads(entry.value)


def cache_set(db: Session, key: str, value):
    expires_at = datetime.utcnow() + timedelta(seconds=SEMANTIC_CACHE_TTL_SECONDS)
    payload = json.dumps(value, separators=(",", ":"))
    entry = db.query(SemanticCacheEntry).filter(SemanticCacheEntry.key == key).first()
    if entry:
        entry.value = payload
        entry.expires_at = expires_at
        entry.updated_at = datetime.utcnow()
    else:
        db.add(SemanticCacheEntry(
            key=key,
            value=payload,
            expires_at=expires_at,
            updated_at=datetime.utcnow(),
        ))
    db.commit()
    return value
