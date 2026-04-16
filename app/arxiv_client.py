from __future__ import annotations
import asyncio
import re
import httpx
import feedparser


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
    # Already a bare ID like "2301.00001" or "math/0503526"
    bare = re.match(r"^(\d{4}\.\d{4,5}(v\d+)?|[a-z\-]+/\d{7}(v\d+)?)$", url_or_id.strip())
    if bare:
        return re.sub(r"v\d+$", "", bare.group(1))

    # URL patterns
    patterns = [
        r"arxiv\.org/abs/([^\s/?#]+)",
        r"arxiv\.org/pdf/([^\s/?#]+?)(?:\.pdf)?(?:\?|$)",
        r"ar5iv\.org/(?:abs|html)/([^\s/?#]+)",
    ]
    for pat in patterns:
        m = re.search(pat, url_or_id)
        if m:
            return re.sub(r"v\d+$", "", m.group(1))
    return None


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
            "title": entry.get("title", "").replace("\n", " ").strip(),
            "authors": authors,
            "abstract": entry.get("summary", "").replace("\n", " ").strip(),
            "published_date": published,
            "url": f"https://arxiv.org/abs/{canonical_id}",
            "pdf_url": pdf_url,
            "citation_count": citation_count,
        }


async def fetch_citation_count(client: httpx.AsyncClient, arxiv_id: str) -> int:
    """Fetch citation count from Semantic Scholar."""
    url = f"https://api.semanticscholar.org/graph/v1/paper/ARXIV:{arxiv_id}"
    resp = await request_with_retry(client, "GET", url, params={"fields": "citationCount"})
    data = resp.json()
    return int(data.get("citationCount") or 0)


async def fetch_citation_count_for_arxiv(arxiv_id: str) -> int:
    async with httpx.AsyncClient(timeout=30) as client:
        return await fetch_citation_count(client, arxiv_id)
