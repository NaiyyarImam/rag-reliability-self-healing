"""Hybrid retrieval: weighted Reciprocal Rank Fusion of lexical, BM25 and
semantic rankings.

RRF combines *ranks*, not raw scores, because cosine, BM25 and embedding
similarity are not on a common scale. Weights let the fusion favour a signal
without pretending the underlying numbers are comparable.
"""

from collections import Counter

from . import bm25, semantic
from .retrieval import retrieve, scoped_chunks

RRF_K = 60
DEFAULT_WEIGHTS = {"lexical": 1.0, "bm25": 1.0, "semantic": 1.0}


def fuse(ranked_lists, k: int = RRF_K) -> list[tuple[dict, float, dict, dict]]:
    """Fuse ``[(name, hits, weight)]`` into ``[(hit, score, ranks, scores)]``."""
    totals: Counter[str] = Counter()
    base: dict[str, dict] = {}
    ranks: dict[str, dict] = {}
    scores: dict[str, dict] = {}
    for name, hits, weight in ranked_lists:
        if weight <= 0:
            continue
        for hit in hits:
            key = hit["chunk_id"]
            totals[key] += weight / (k + hit["rank"])
            ranks.setdefault(key, {})[name] = hit["rank"]
            scores.setdefault(key, {})[name] = hit.get("score")
            base.setdefault(key, hit)
    ordered = sorted(totals.items(), key=lambda item: (-item[1], item[0]))
    return [
        (base[key], value, ranks.get(key, {}), scores.get(key, {}))
        for key, value in ordered
    ]


def search(db, query: str, top_k: int, weights: dict | None = None, depth: int | None = None):
    settings_weights = {**DEFAULT_WEIGHTS, **(weights or {})}
    candidate_depth = depth or max(top_k * 4, 20)
    rows = scoped_chunks(db, query)

    lexical_hits = retrieve(db, query, candidate_depth, 0.0, rows=rows)
    bm25_hits = bm25.search(db, query, candidate_depth, rows=rows)
    semantic_hits, _build = semantic.search(
        db, query, candidate_depth, rows=rows, ensure=False
    )

    fused = fuse(
        [
            ("lexical", lexical_hits, settings_weights["lexical"]),
            ("bm25", bm25_hits, settings_weights["bm25"]),
            ("semantic", semantic_hits, settings_weights["semantic"]),
        ]
    )

    hits = []
    for rank, (base, score, ranks, component_scores) in enumerate(fused[:top_k], start=1):
        hits.append(
            {
                "chunk_id": base["chunk_id"],
                "document_id": base["document_id"],
                "document_name": base["document_name"],
                "page": base["page"],
                "text": base["text"],
                "score": round(score, 6),
                "hybrid_score": round(score, 6),
                "retrieval_method": "hybrid",
                "component_ranks": ranks,
                "component_scores": component_scores,
                "rank": rank,
            }
        )
    return hits
