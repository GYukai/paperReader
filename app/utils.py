from __future__ import annotations

import json
from datetime import datetime


def utcnow() -> datetime:
    return datetime.utcnow()


def parse_json_field(raw: str | None, fallback):
    if not raw:
        return fallback
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return fallback
