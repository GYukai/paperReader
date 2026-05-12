from __future__ import annotations

import hashlib
import json
import re
from typing import Any

NOTE_DOC_VERSION = 1
NOTE_BLOCK_TYPES = {"paragraph", "heading", "list", "numbered_list", "quote", "equation", "code"}
LIST_BLOCK_TYPES = {"list", "numbered_list"}
LIST_INDENT_UNIT = 2


def stable_block_id(text: str, index: int) -> str:
    digest = hashlib.sha1(f"{index}:{text}".encode("utf-8")).hexdigest()[:12]
    return f"b-{index + 1}-{digest}"


def normalize_block_indent(value: Any) -> int:
    try:
        numeric = int(value)
    except (TypeError, ValueError):
        return 0
    return max(0, numeric)


def block_indent_prefix(indent: Any) -> str:
    return " " * (normalize_block_indent(indent) * LIST_INDENT_UNIT)


def markdown_to_note_doc(markdown: str | None) -> dict:
    text = markdown or ""
    if not text.strip():
        return {"version": NOTE_DOC_VERSION, "blocks": []}

    blocks = []
    chunks = [re.sub(r"^\n+|\n+$", "", chunk) for chunk in re.split(r"\n\s*\n", text) if chunk.strip()]
    next_index = 0

    def push_block(block_type: str, block_text: str, indent: int = 0) -> None:
        nonlocal next_index
        blocks.append({
            "id": stable_block_id(block_text, next_index),
            "type": block_type,
            "text": block_text,
            "indent": normalize_block_indent(indent) if block_type in LIST_BLOCK_TYPES else 0,
        })
        next_index += 1

    for chunk in chunks:
        block_type = "paragraph"
        block_text = chunk
        if chunk.startswith("```"):
            block_type = "code"
            block_text = re.sub(r"^```[^\n]*\n?", "", chunk)
            block_text = re.sub(r"\n?```$", "", block_text)
        elif re.match(r"^\$\$[\s\S]*\$\$$", chunk):
            block_type = "equation"
            block_text = re.sub(r"^\$\$(?:\n)?", "", chunk)
            block_text = re.sub(r"(?:\n)?\$\$$", "", block_text)
        elif re.match(r"^#{1,6}\s+", chunk):
            block_type = "heading"
            block_text = re.sub(r"^#{1,6}\s+", "", chunk).strip()
        elif chunk.startswith(">"):
            block_type = "quote"
            block_text = "\n".join(line[1:].lstrip() if line.startswith(">") else line for line in chunk.splitlines()).strip()
        elif re.match(r"^\s*\d+\.\s+", chunk):
            block_type = "numbered_list"
        elif re.match(r"^\s*[-*+]\s+", chunk):
            block_type = "list"
        if block_type in LIST_BLOCK_TYPES:
            line_pattern = r"^(\s*)\d+\.\s+(.*)$" if block_type == "numbered_list" else r"^(\s*)[-*+]\s+(.*)$"
            for line in chunk.splitlines():
                match = re.match(line_pattern, line)
                if not match:
                    continue
                leading_spaces, item_text = match.groups()
                indent = len(leading_spaces or "") // LIST_INDENT_UNIT
                push_block(block_type, item_text.strip(), indent)
            continue
        push_block(block_type, block_text)
    return {"version": NOTE_DOC_VERSION, "blocks": blocks}


def normalize_note_doc(value: Any, fallback_markdown: str | None = "") -> dict:
    if value is None:
        return markdown_to_note_doc(fallback_markdown)
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return markdown_to_note_doc(fallback_markdown)
        try:
            value = json.loads(stripped)
        except json.JSONDecodeError:
            return markdown_to_note_doc(value)
    if not isinstance(value, dict):
        return markdown_to_note_doc(fallback_markdown)

    raw_blocks = value.get("blocks")
    if not isinstance(raw_blocks, list):
        return markdown_to_note_doc(fallback_markdown)

    blocks = []
    seen_ids: set[str] = set()
    for index, raw_block in enumerate(raw_blocks):
        if not isinstance(raw_block, dict):
            continue
        text = str(raw_block.get("text") or "")
        block_type = str(raw_block.get("type") or "paragraph")
        if block_type not in NOTE_BLOCK_TYPES:
            block_type = "paragraph"
        block_id = str(raw_block.get("id") or "").strip() or stable_block_id(text, index)
        if block_id in seen_ids:
            block_id = stable_block_id(f"{block_id}:{text}", index)
        seen_ids.add(block_id)
        blocks.append({
            "id": block_id,
            "type": block_type,
            "text": text,
            "indent": normalize_block_indent(raw_block.get("indent")) if block_type in LIST_BLOCK_TYPES else 0,
        })
    return {"version": NOTE_DOC_VERSION, "blocks": blocks}


def note_doc_to_markdown(note_doc: dict) -> str:
    parts = []
    previous_was_list = False
    for block in normalize_note_doc(note_doc).get("blocks", []):
        raw_text = str(block.get("text") or "")
        if not raw_text.strip() and block.get("type") not in {"code", "equation"}:
            continue
        block_type = block.get("type") or "paragraph"
        indent = block_indent_prefix(block.get("indent"))
        part = ""
        if block_type == "heading":
            part = f"## {raw_text.strip()}"
        elif block_type == "quote":
            part = "\n".join(f"> {line}" for line in raw_text.strip().splitlines())
        elif block_type == "list":
            part = f"{indent}- {raw_text.strip()}"
        elif block_type == "numbered_list":
            part = f"{indent}1. {raw_text.strip()}"
        elif block_type == "equation":
            part = f"$$\n{raw_text}\n$$"
        elif block_type == "code":
            part = f"```\n{raw_text}\n```"
        else:
            part = raw_text.strip()
        is_list = block_type in LIST_BLOCK_TYPES
        if is_list and previous_was_list and parts:
            parts[-1] = f"{parts[-1]}\n{part}"
        else:
            parts.append(part)
        previous_was_list = is_list
    return "\n\n".join(parts)


def note_doc_block_ids(note_doc: dict) -> set[str]:
    return {
        str(block.get("id"))
        for block in normalize_note_doc(note_doc).get("blocks", [])
        if block.get("id")
    }


def excerpt_for_text(value: str | None, limit: int = 420) -> str:
    text = re.sub(r"\s+", " ", (value or "").strip())
    return text[:limit]
