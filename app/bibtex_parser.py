from __future__ import annotations
"""
Minimal BibTeX parser that extracts arXiv IDs from .bib entries.
Handles eprint/archivePrefix, url, and arXiv DOI fields.
"""
import re
from .arxiv_client import extract_arxiv_id


def _get_field(body: str, field: str) -> str | None:
    """Extract a simple field value from a BibTeX entry body."""
    pattern = re.compile(
        rf'\b{re.escape(field)}\s*=\s*(?:\{{([^{{}}]*(?:\{{[^{{}}]*\}}[^{{}}]*)*)\}}|"([^"]*)")',
        re.IGNORECASE,
    )
    m = pattern.search(body)
    if m:
        return (m.group(1) or m.group(2) or "").strip()
    return None


def _arxiv_id_from_entry(body: str) -> str | None:
    """Try every known field location to find an arXiv ID."""
    # 1. eprint + archivePrefix = arXiv
    eprint = _get_field(body, "eprint")
    if eprint:
        arch = _get_field(body, "archivePrefix") or ""
        if arch.lower() == "arxiv" or re.match(r"\d{4}\.\d{4,5}", eprint):
            return re.sub(r"v\d+$", "", eprint.strip())

    # 2. url field
    url = _get_field(body, "url")
    if url:
        aid = extract_arxiv_id(url)
        if aid:
            return aid

    # 3. arXiv DOI: 10.48550/arXiv.XXXX.XXXXX
    doi = _get_field(body, "doi")
    if doi:
        m = re.search(r"arXiv\.(\d{4}\.\d{4,5})", doi, re.IGNORECASE)
        if m:
            return m.group(1)

    return None


def parse_bib(text: str) -> list[dict]:
    """
    Parse BibTeX text and return a list of entries:
      {"key": str, "arxiv_id": str | None}

    Non-arXiv entries are included with arxiv_id=None so the caller can
    report them to the user.
    """
    results = []

    # Strip BibTeX comments (@comment{...} and % lines)
    text = re.sub(r"@comment\s*\{[^}]*\}", "", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"(?m)^%.*$", "", text)

    # Split on @ markers that start a real entry
    # We match: @type { key , ...body... } where body ends before the next @
    entry_re = re.compile(
        r"@(?!string|preamble|comment)(\w+)\s*\{([^,]+),(.+?)(?=\n\s*@|\Z)",
        re.IGNORECASE | re.DOTALL,
    )

    seen_keys = set()
    for m in entry_re.finditer(text):
        key = m.group(2).strip()
        body = m.group(3)

        if key in seen_keys:
            continue
        seen_keys.add(key)

        arxiv_id = _arxiv_id_from_entry(body)
        results.append({"key": key, "arxiv_id": arxiv_id})

    return results
