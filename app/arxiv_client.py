from __future__ import annotations
import asyncio
import html
import re
from urllib.parse import quote, unquote
import httpx
import feedparser


ARXIV_ID_RE = r"(?:\d{4}\.\d{4,5}(?:v\d+)?|[a-z][\w.\-]+/\d{7}(?:v\d+)?)"
DOI_RE = re.compile(r"\b(10\.\d{4,9}/[^\s\"<>]+)", re.IGNORECASE)


async def request_with_retry(client: httpx.AsyncClient, method: str, url: str, *, attempts: int = 5, **kwargs):
    last_error = None
    for attempt in range(attempts):
        try:
            resp = await client.request(method, url, **kwargs)
            if resp.status_code == 429 or 500 <= resp.status_code < 600:
                retry_after = resp.headers.get("Retry-After")
                if attempt == attempts - 1:
                    resp.raise_for_status()
                delay = float(retry_after) if retry_after and retry_after.isdigit() else min(2 ** attempt, 12)
                await asyncio.sleep(delay)
                continue
            resp.raise_for_status()
            return resp
        except (httpx.HTTPError, httpx.TimeoutException) as exc:
            last_error = exc
            if attempt == attempts - 1:
                raise
            await asyncio.sleep(min(2 ** attempt, 12))
    if last_error:
        raise last_error


def extract_arxiv_id(url_or_id: str) -> str | None:
    """Extract normalized arxiv ID from URL or raw ID string."""
    raw = unquote((url_or_id or "").strip())

    # Already a bare ID like "2301.00001" or "math/0503526"
    bare = re.match(rf"^({ARXIV_ID_RE})$", raw, re.IGNORECASE)
    if bare:
        return re.sub(r"v\d+$", "", bare.group(1))

    # Common arXiv/ar5iv URL patterns, including query strings and PDF fragments.
    patterns = [
        rf"(?:export\.)?arxiv\.org/(?:abs|pdf|html|format|e-print)/({ARXIV_ID_RE})(?:\.pdf)?(?=[/?#\s]|$)",
        rf"ar5iv\.org/(?:abs|html)/({ARXIV_ID_RE})(?:\.pdf)?(?=[/?#\s]|$)",
    ]
    for pat in patterns:
        m = re.search(pat, raw, re.IGNORECASE)
        if m:
            return re.sub(r"v\d+$", "", m.group(1))

    # Be permissive for other arxiv.org paths such as /ftp/arxiv/papers/....
    if re.search(r"(?:^|://)(?:[^/\s]+\.)?arxiv\.org(?:[/:]|$)", raw, re.IGNORECASE):
        m = re.search(ARXIV_ID_RE, raw, re.IGNORECASE)
        if m:
            return re.sub(r"v\d+$", "", m.group(0))
    return None


def extract_doi(value: str | None) -> str | None:
    """Extract a normalized DOI from a DOI string, DOI URL, or publisher URL."""
    raw = unquote((value or "").strip())
    if not raw:
        return None
    raw = re.sub(r"(?i)^doi:\s*", "", raw)
    raw = re.sub(r"(?i)^https?://(?:dx\.)?doi\.org/", "", raw)
    match = DOI_RE.search(raw)
    if not match:
        return None
    doi = match.group(1).split("#", 1)[0].split("?", 1)[0].rstrip(".,;\"'")
    return doi.lower() or None


def doi_surrogate_arxiv_id(doi: str) -> str:
    return f"doi:{doi}"


async def fetch_paper(arxiv_id: str, *, include_citation_count: bool = True) -> dict:
    """Fetch paper metadata from arXiv API."""
    url = f"https://export.arxiv.org/api/query?id_list={arxiv_id}&max_results=1"
    async with httpx.AsyncClient(timeout=15) as client:
        resp = await request_with_retry(client, "GET", url)

        feed = feedparser.parse(resp.text)
        if not feed.entries:
            raise ValueError(f"Paper not found: {arxiv_id}")

        entry = feed.entries[0]

        # Resolve canonical ID (strip version)
        canonical_id = re.sub(r"v\d+$", "", entry.get("id", "").split("/abs/")[-1])

        authors = [a.get("name", "") for a in entry.get("authors", [])]

        # PDF link
        pdf_url = f"https://arxiv.org/pdf/{canonical_id}.pdf"
        for link in entry.get("links", []):
            if link.get("type") == "application/pdf":
                pdf_url = link.get("href", pdf_url)
                break

        published = entry.get("published", "")[:10]  # YYYY-MM-DD
        citation_count = 0
        if include_citation_count:
            try:
                citation_count = await fetch_citation_count(client, canonical_id)
            except Exception:
                citation_count = 0

        return {
            "arxiv_id": canonical_id,
            "doi": None,
            "source_type": "arxiv",
            "title": entry.get("title", "").replace("\n", " ").strip(),
            "authors": authors,
            "abstract": entry.get("summary", "").replace("\n", " ").strip(),
            "published_date": published,
            "url": f"https://arxiv.org/abs/{canonical_id}",
            "pdf_url": pdf_url,
            "citation_count": citation_count,
        }


def _first_string(value) -> str:
    if isinstance(value, list):
        return str(value[0]).strip() if value else ""
    return str(value or "").strip()


def _strip_markup(value: str) -> str:
    text = html.unescape(value or "")
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _crossref_authors(message: dict) -> list[str]:
    authors = []
    for author in message.get("author") or []:
        if not isinstance(author, dict):
            continue
        name = " ".join(part for part in [author.get("given"), author.get("family")] if part)
        if not name:
            name = author.get("name") or ""
        if name:
            authors.append(name)
    return authors


def _crossref_date(message: dict) -> str:
    for key in ("published-print", "published-online", "published", "issued", "created"):
        parts = (message.get(key) or {}).get("date-parts") or []
        if not parts or not parts[0]:
            continue
        date_parts = [str(part).zfill(2) if index > 0 else str(part) for index, part in enumerate(parts[0][:3])]
        return "-".join(date_parts)
    return ""


def _crossref_pdf_url(message: dict) -> str:
    for link in message.get("link") or []:
        if not isinstance(link, dict):
            continue
        url = link.get("URL") or ""
        content_type = (link.get("content-type") or "").lower()
        if url and ("pdf" in content_type or url.split("?", 1)[0].lower().endswith(".pdf")):
            return url
    return ""


async def fetch_paper_by_doi(doi: str, *, source_url: str = "", include_citation_count: bool = True) -> dict:
    """Fetch paper metadata from Crossref for a DOI-backed paper."""
    canonical_doi = extract_doi(doi) or doi.strip().lower()
    if not canonical_doi:
        raise ValueError("DOI is required")

    url = f"https://api.crossref.org/works/{quote(canonical_doi, safe='')}"
    headers = {"User-Agent": "paper-reader/1.0"}
    async with httpx.AsyncClient(timeout=15, headers=headers) as client:
        resp = await request_with_retry(client, "GET", url)
        message = (resp.json() or {}).get("message") or {}
        resolved_doi = extract_doi(message.get("DOI")) or canonical_doi

        title = _first_string(message.get("title"))
        if not title:
            raise ValueError(f"DOI metadata did not include a title: {canonical_doi}")

        primary_url = (
            ((message.get("resource") or {}).get("primary") or {}).get("URL")
            or message.get("URL")
            or f"https://doi.org/{resolved_doi}"
        )
        citation_count = 0
        if include_citation_count:
            try:
                citation_count = await fetch_citation_count(client, resolved_doi, id_type="DOI")
            except Exception:
                citation_count = 0

        return {
            "arxiv_id": doi_surrogate_arxiv_id(resolved_doi),
            "doi": resolved_doi,
            "source_type": "doi",
            "title": title.replace("\n", " ").strip(),
            "authors": _crossref_authors(message),
            "abstract": _strip_markup(message.get("abstract") or ""),
            "published_date": _crossref_date(message),
            "url": source_url.strip() or primary_url,
            "pdf_url": _crossref_pdf_url(message),
            "citation_count": citation_count,
        }


async def fetch_citation_count(client: httpx.AsyncClient, identifier: str, *, id_type: str = "ARXIV") -> int:
    """Fetch citation count from Semantic Scholar."""
    url = f"https://api.semanticscholar.org/graph/v1/paper/{id_type}:{quote(identifier, safe='')}"
    resp = await request_with_retry(client, "GET", url, params={"fields": "citationCount"})
    data = resp.json()
    return int(data.get("citationCount") or 0)


async def fetch_citation_count_for_arxiv(arxiv_id: str) -> int:
    async with httpx.AsyncClient(timeout=30) as client:
        return await fetch_citation_count(client, arxiv_id, id_type="ARXIV")


async def fetch_citation_count_for_doi(doi: str) -> int:
    async with httpx.AsyncClient(timeout=30) as client:
        return await fetch_citation_count(client, doi, id_type="DOI")
