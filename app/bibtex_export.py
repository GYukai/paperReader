from __future__ import annotations

import re
import unicodedata
from typing import Any, Iterable
from urllib.parse import quote


ASCII_ESCAPES = {
    "\\": r"\textbackslash{}",
    "{": r"\{",
    "}": r"\}",
    "#": r"\#",
    "$": r"\$",
    "%": r"\%",
    "&": r"\&",
    "_": r"\_",
    "~": r"\textasciitilde{}",
    "^": r"\textasciicircum{}",
}

COMBINING_ACCENTS = {
    "\u0300": r"\`",
    "\u0301": r"\'",
    "\u0302": r"\^",
    "\u0303": r"\~",
    "\u0304": r"\=",
    "\u0306": r"\u",
    "\u0307": r"\.",
    "\u0308": r'\"',
    "\u030A": r"\r",
    "\u030B": r"\H",
    "\u030C": r"\v",
    "\u0323": r"\d",
    "\u0327": r"\c",
    "\u0328": r"\k",
}

UNICODE_TEXT_MAP = {
    "\u00A0": " ",
    "\u00B5": r"{$\mu$}",
    "\u00B7": r"{$\cdot$}",
    "\u00B0": r"{$^\circ$}",
    "\u00D7": r"{$\times$}",
    "\u00F7": r"{$\div$}",
    "\u00DF": r"\ss{}",
    "\u0131": r"\i",
    "\u0142": r"\l{}",
    "\u0141": r"\L{}",
    "\u0148": r"\'{n}",
    "\u0152": r"\OE{}",
    "\u0153": r"\oe{}",
    "\u015E": r"\c{S}",
    "\u015F": r"\c{s}",
    "\u0160": r"\v{S}",
    "\u0161": r"\v{s}",
    "\u0178": r'\"{Y}',
    "\u017D": r"\v{Z}",
    "\u017E": r"\v{z}",
    "\u01F5": r"\'{g}",
    "\u0219": r"\c{s}",
    "\u021B": r"\c{t}",
    "\u03B1": r"{$\alpha$}",
    "\u03B2": r"{$\beta$}",
    "\u03B3": r"{$\gamma$}",
    "\u03B4": r"{$\delta$}",
    "\u03B5": r"{$\epsilon$}",
    "\u03B6": r"{$\zeta$}",
    "\u03B7": r"{$\eta$}",
    "\u03B8": r"{$\theta$}",
    "\u03B9": r"{$\iota$}",
    "\u03BA": r"{$\kappa$}",
    "\u03BB": r"{$\lambda$}",
    "\u03BC": r"{$\mu$}",
    "\u03BD": r"{$\nu$}",
    "\u03BE": r"{$\xi$}",
    "\u03BF": r"o",
    "\u03C0": r"{$\pi$}",
    "\u03C1": r"{$\rho$}",
    "\u03C2": r"{$\varsigma$}",
    "\u03C3": r"{$\sigma$}",
    "\u03C4": r"{$\tau$}",
    "\u03C5": r"{$\upsilon$}",
    "\u03C6": r"{$\phi$}",
    "\u03C7": r"{$\chi$}",
    "\u03C8": r"{$\psi$}",
    "\u03C9": r"{$\omega$}",
    "\u03D5": r"{$\phi$}",
    "\u03D6": r"{$\pi$}",
    "\u03F0": r"{$\kappa$}",
    "\u03F1": r"{$\rho$}",
    "\u03F5": r"{$\epsilon$}",
    "\u0391": "A",
    "\u0392": "B",
    "\u0393": r"{$\Gamma$}",
    "\u0394": r"{$\Delta$}",
    "\u0395": "E",
    "\u0396": "Z",
    "\u0397": "H",
    "\u0398": r"{$\Theta$}",
    "\u0399": "I",
    "\u039A": "K",
    "\u039B": r"{$\Lambda$}",
    "\u039C": "M",
    "\u039D": "N",
    "\u039E": r"{$\Xi$}",
    "\u039F": "O",
    "\u03A0": r"{$\Pi$}",
    "\u03A1": "P",
    "\u03A3": r"{$\Sigma$}",
    "\u03A4": "T",
    "\u03A5": r"{$\Upsilon$}",
    "\u03A6": r"{$\Phi$}",
    "\u03A7": "X",
    "\u03A8": r"{$\Psi$}",
    "\u03A9": r"{$\Omega$}",
    "\u200B": "",
    "\u200C": "",
    "\u200D": "",
    "\u2060": "",
    "\u2010": "-",
    "\u2011": "-",
    "\u2012": "--",
    "\u2013": "--",
    "\u2014": "---",
    "\u2015": "---",
    "\u2018": "'",
    "\u2019": "'",
    "\u201A": ",",
    "\u201C": '"',
    "\u201D": '"',
    "\u201E": '"',
    "\u00AB": "<<",
    "\u00BB": ">>",
    "\u2026": r"\ldots{}",
    "\u2212": r"{$-$}",
    "\u2260": r"{$\neq$}",
    "\u2264": r"{$\leq$}",
    "\u2265": r"{$\geq$}",
    "\u2248": r"{$\approx$}",
    "\u2245": r"{$\cong$}",
    "\u223C": r"{$\sim$}",
    "\u221E": r"{$\infty$}",
    "\u2202": r"{$\partial$}",
    "\u2206": r"{$\Delta$}",
    "\u2207": r"{$\nabla$}",
    "\u2208": r"{$\in$}",
    "\u2209": r"{$\notin$}",
    "\u2227": r"{$\wedge$}",
    "\u2228": r"{$\vee$}",
    "\u2229": r"{$\cap$}",
    "\u222A": r"{$\cup$}",
    "\u222B": r"{$\int$}",
    "\u222C": "double integral",
    "\u222E": r"{$\oint$}",
    "\u2211": r"{$\sum$}",
    "\u220F": r"{$\prod$}",
    "\u221A": "sqrt",
    "\u2190": r"{$\leftarrow$}",
    "\u2192": r"{$\rightarrow$}",
    "\u2194": r"{$\leftrightarrow$}",
    "\u21D0": r"{$\Leftarrow$}",
    "\u21D2": r"{$\Rightarrow$}",
    "\u21D4": r"{$\Leftrightarrow$}",
    "\u21A6": r"{$\mapsto$}",
    "\u2282": r"{$\subset$}",
    "\u2283": r"{$\supset$}",
    "\u2284": r"{$\not\subset$}",
    "\u2286": r"{$\subseteq$}",
    "\u2287": r"{$\supseteq$}",
    "\u2295": r"{$\oplus$}",
    "\u2297": r"{$\otimes$}",
    "\u00B1": r"{$\pm$}",
    "\u2022": r"{$\bullet$}",
    "\u2023": "triangleright",
    "\u2217": r"{$\ast$}",
    "\u00A7": r"\S{}",
    "\u2030": "permille",
    "\u2113": r"{$\ell$}",
    "\u211C": r"{$\Re$}",
    "\u2111": r"{$\Im$}",
    "\u2115": "N",
    "\u211A": "Q",
    "\u211D": "R",
    "\u2124": "Z",
    "\u2102": "C",
    "\u00A9": "(c)",
    "\u00AE": "(R)",
    "\u2122": "(TM)",
}


def _apply_accents(base: str, accents: list[str]) -> str:
    if base == "i":
        base_tex = r"\i"
    elif base == "j":
        base_tex = r"\j"
    else:
        base_tex = base

    result = base_tex
    for accent in reversed(accents):
        result = f"{accent}{{{result}}}"
    return result


def _escape_unicode_char(char: str) -> str:
    direct = UNICODE_TEXT_MAP.get(char)
    if direct is not None:
        return direct

    normalized = unicodedata.normalize("NFKD", char)
    if normalized != char:
        base_chars: list[str] = []
        accents: list[str] = []
        for part in normalized:
            accent = COMBINING_ACCENTS.get(part)
            if accent is not None:
                accents.append(accent)
                continue
            if unicodedata.category(part).startswith("M"):
                continue
            base_chars.append(part)

        if accents and len(base_chars) == 1 and base_chars[0].isascii() and base_chars[0].isalpha():
            return _apply_accents(base_chars[0], accents)

        if normalized.isascii():
            return escape_bibtex_text(normalized)

    name = unicodedata.name(char, "")
    if name.startswith("GREEK SMALL LETTER "):
        symbol = name.removeprefix("GREEK SMALL LETTER ").lower().replace("FINAL SIGMA", "varsigma")
        greek_map = {
            "alpha": r"{$\alpha$}",
            "beta": r"{$\beta$}",
            "gamma": r"{$\gamma$}",
            "delta": r"{$\delta$}",
            "epsilon": r"{$\epsilon$}",
            "zeta": r"{$\zeta$}",
            "eta": r"{$\eta$}",
            "theta": r"{$\theta$}",
            "iota": r"{$\iota$}",
            "kappa": r"{$\kappa$}",
            "lambda": r"{$\lambda$}",
            "mu": r"{$\mu$}",
            "nu": r"{$\nu$}",
            "xi": r"{$\xi$}",
            "omicron": "o",
            "pi": r"{$\pi$}",
            "rho": r"{$\rho$}",
            "sigma": r"{$\sigma$}",
            "varsigma": r"{$\varsigma$}",
            "tau": r"{$\tau$}",
            "upsilon": r"{$\upsilon$}",
            "phi": r"{$\phi$}",
            "chi": r"{$\chi$}",
            "psi": r"{$\psi$}",
            "omega": r"{$\omega$}",
        }
        if symbol in greek_map:
            return greek_map[symbol]

    if name.startswith("GREEK CAPITAL LETTER "):
        symbol = name.removeprefix("GREEK CAPITAL LETTER ").lower()
        capital_map = {
            "gamma": r"{$\Gamma$}",
            "delta": r"{$\Delta$}",
            "theta": r"{$\Theta$}",
            "lambda": r"{$\Lambda$}",
            "xi": r"{$\Xi$}",
            "pi": r"{$\Pi$}",
            "sigma": r"{$\Sigma$}",
            "upsilon": r"{$\Upsilon$}",
            "phi": r"{$\Phi$}",
            "psi": r"{$\Psi$}",
            "omega": r"{$\Omega$}",
        }
        if symbol in capital_map:
            return capital_map[symbol]
        latin_map = {
            "alpha": "A",
            "beta": "B",
            "epsilon": "E",
            "zeta": "Z",
            "eta": "H",
            "iota": "I",
            "kappa": "K",
            "mu": "M",
            "nu": "N",
            "omicron": "O",
            "rho": "P",
            "tau": "T",
            "upsilon": "Y",
            "chi": "X",
        }
        if symbol in latin_map:
            return latin_map[symbol]

    if normalized.isascii():
        return escape_bibtex_text(normalized)

    return "?"


def escape_bibtex_text(value: Any) -> str:
    text = str(value or "")
    result: list[str] = []
    for char in text:
        if char in ASCII_ESCAPES:
            result.append(ASCII_ESCAPES[char])
            continue
        if char in "\r\n\t":
            result.append(" ")
            continue
        if char == "\f" or char == "\v":
            result.append(" ")
            continue
        if char == " ":
            result.append(" ")
            continue
        if unicodedata.category(char).startswith("Z"):
            result.append(" ")
            continue
        if ord(char) < 128:
            result.append(char)
            continue
        result.append(_escape_unicode_char(char))
    return "".join(result)


def normalize_identifier_value(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    return quote(text, safe=":/?#[]@!$&'()*+,;=%._-")


def has_real_arxiv_id(paper: Any) -> bool:
    arxiv_id = str(getattr(paper, "arxiv_id", "") or "").strip()
    return bool(arxiv_id and not arxiv_id.lower().startswith("doi:"))


def paper_export_url(paper: Any) -> str:
    if has_real_arxiv_id(paper):
        return f"https://arxiv.org/abs/{str(getattr(paper, 'arxiv_id', '')).strip()}"

    url = str(getattr(paper, "url", "") or "").strip()
    if url:
        return url

    return str(getattr(paper, "pdf_url", "") or "").strip()


def to_bibtex_key(paper: Any) -> str:
    authors = getattr(paper, "authors", None) or []
    first_author = str(authors[0] if authors else "paper").strip()
    author_part = first_author.split()[-1] if first_author.split() else "paper"
    author_part = (
        unicodedata.normalize("NFKD", author_part)
        .encode("ascii", "ignore")
        .decode("ascii")
    )
    author_part = re.sub(r"[^a-zA-Z0-9]+", "", author_part).lower()
    if not author_part:
        author_part = "paper"

    year = str(getattr(paper, "published_date", "") or "")[:4] or "nodate"
    suffix_source = getattr(paper, "arxiv_id", None) if has_real_arxiv_id(paper) else (getattr(paper, "doi", None) or getattr(paper, "id", ""))
    suffix = re.sub(r"[^a-zA-Z0-9]+", "", str(suffix_source))
    return f"{author_part}{year}{suffix}"


def format_bibtex_entry(paper: Any) -> str:
    authors = [str(author).strip() for author in (getattr(paper, "authors", None) or []) if str(author).strip()]
    title = escape_bibtex_text(getattr(paper, "title", "") or "")
    author_field = escape_bibtex_text(" and ".join(authors))
    year = str(getattr(paper, "published_date", "") or "")[:4]
    doi = normalize_identifier_value(getattr(paper, "doi", "") or "")
    url = normalize_identifier_value(paper_export_url(paper))
    arxiv_id = str(getattr(paper, "arxiv_id", "") or "").strip()
    citation_count = getattr(paper, "citation_count", None) or 0
    citation_source = str(getattr(paper, "citation_source", "") or "").strip()

    lines = [
        f"@misc{{{to_bibtex_key(paper)},",
        f"  title = {{{title}}},",
        f"  author = {{{author_field}}},",
        f"  year = {{{year}}},",
    ]

    if doi:
        lines.append(f"  doi = {{{doi}}},")
    if has_real_arxiv_id(paper) and arxiv_id:
        lines.extend([
            f"  eprint = {{{normalize_identifier_value(arxiv_id)}}},",
            "  archivePrefix = {arXiv},",
        ])
    if url:
        lines.append(f"  url = {{{url}}},")
    if citation_source:
        note = escape_bibtex_text(f"Citations: {citation_count} ({citation_source})")
        lines.append(f"  note = {{{note}}},")

    lines.append("}")
    return "\n".join(lines)


def format_bibtex_export(papers: Iterable[Any]) -> str:
    return "\n\n".join(format_bibtex_entry(paper) for paper in papers)


def biblatex_filename(collection_name: str | None) -> str:
    base_name = str(collection_name or "collection").strip()
    base_name = re.sub(r'[\\/:*?"<>|]+', "-", base_name)
    base_name = re.sub(r"\s+", " ", base_name).strip()[:80]
    return f"{base_name or 'collection'}.bib"
