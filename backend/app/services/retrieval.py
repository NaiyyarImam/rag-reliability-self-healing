"""Lexical retrieval baseline plus shared corpus scoping.

The original bag-of-words cosine scorer is kept byte-for-byte compatible in
behaviour so the existing pipeline, tests and stored runs remain valid. BM25,
semantic, hybrid and reranked retrieval live in sibling modules and reuse the
same corpus scoping so every method is compared over an identical candidate
set.
"""

import math
import re
from collections import Counter

STOP = {"what","when","where","which","who","does","with","from","that","this","there","their","about","have","will","would","could","should","for","the","and","are","was","were","is","in","of","to","a","an","on","it","by","be"}

RANGE_RE = re.compile(r"\b(20\d\d)\s*[-–—/]\s*(20\d\d)\b")


def terms(text: str) -> list[str]:
    return [x for x in re.findall(r"[a-z0-9]+", text.lower()) if x not in STOP]


def embed(text: str) -> dict[str, int]:
    return dict(Counter(terms(text)))


def similarity(a: str, b: str) -> float:
    va, vb = embed(a), embed(b)
    if not va or not vb:
        return 0.0
    dot = sum(v * vb.get(k, 0) for k, v in va.items())
    norm = math.sqrt(sum(v * v for v in va.values()) * sum(v * v for v in vb.values()))
    return dot / norm if norm else 0.0


def _ranges(text: str) -> set[tuple[str, str]]:
    return {tuple(m.groups()) for m in RANGE_RE.finditer(text)}


def scoped_chunks(db, query: str):
    """Chunks eligible for the query under the existing academic-period rule.

    When the query names an explicit session range and the corpus contains that
    range, chunks naming a *different* range are excluded. Chunks without a
    range are always kept. This is corpus scoping, not ranking, so it is shared
    by all five retrieval methods.
    """
    from ..models import Chunk

    rows = db.query(Chunk).all()
    requested = _ranges(query)
    exact_period_present = any(requested & _ranges(row.text) for row in rows)
    if exact_period_present and requested:
        rows = [row for row in rows if not _ranges(row.text) or (_ranges(row.text) & requested)]
    return rows


def retrieve(db, query: str, top_k: int, threshold: float = 0.0, rows=None):
    """Baseline lexical cosine retrieval (the pre-CP3-B implementation)."""
    chunks = rows if rows is not None else scoped_chunks(db, query)
    hits = []
    for chunk in chunks:
        score = similarity(query, chunk.text)
        if score >= threshold:
            hits.append(
                {
                    "chunk_id": chunk.id,
                    "document_id": chunk.document_id,
                    "document_name": chunk.document.name,
                    "page": chunk.page,
                    "text": chunk.text,
                    "score": round(score, 4),
                    "lexical_score": round(score, 4),
                    "retrieval_method": "lexical",
                }
            )
    ranked = sorted(hits, key=lambda x: x["score"], reverse=True)[:top_k]
    for index, hit in enumerate(ranked):
        hit["rank"] = index + 1
    return ranked
