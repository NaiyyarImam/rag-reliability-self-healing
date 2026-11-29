"""The Retrieval Comparison Laboratory backend.

Five retrieval methods are executed over the *same* scoped chunk corpus with
the *same* query and the *same* top-K. Nothing is simulated: every passage,
document name, page number, rank and score below comes from a live run over the
stored chunks.

There is no relevance ground truth in this repository, so the response reports
observations only (rankings, timings, overlap) and never a "best method" claim.
"""

from __future__ import annotations

import time
from datetime import datetime, UTC

from sqlalchemy import func

from ..models import Chunk, Document
from . import bm25, hybrid, rerank, semantic
from .retrieval import retrieve, scoped_chunks

METHOD_SPECS = [
    {
        "id": "lexical",
        "label": "Lexical cosine",
        "short": "Lexical",
        "description": "The original bag-of-words TF cosine similarity used before CP3-B.",
        "score_label": "cosine similarity",
        "score_scale": "0–1, higher is closer",
    },
    {
        "id": "bm25",
        "label": "BM25",
        "short": "BM25",
        "description": "Okapi BM25 with corpus IDF, term-frequency saturation and length normalisation.",
        "score_label": "BM25 score",
        "score_scale": "unbounded, corpus-relative",
    },
    {
        "id": "semantic",
        "label": "Semantic (ONNX)",
        "short": "Semantic",
        "description": "BAAI/bge-small-en-v1.5 embeddings via FastEmbed, cosine over stored vectors.",
        "score_label": "embedding cosine",
        "score_scale": "−1–1, higher is closer",
    },
    {
        "id": "hybrid",
        "label": "Hybrid RRF",
        "short": "Hybrid",
        "description": "Weighted Reciprocal Rank Fusion of the lexical, BM25 and semantic rankings.",
        "score_label": "RRF score",
        "score_scale": "rank-derived, higher is stronger",
    },
    {
        "id": "hybrid_rerank",
        "label": "Hybrid + rerank",
        "short": "Reranked",
        "description": "The hybrid candidates rescored by a local ONNX cross-encoder.",
        "score_label": "cross-encoder logit",
        "score_scale": "unbounded, comparable only within this query",
    },
]

METHOD_IDS = [spec["id"] for spec in METHOD_SPECS]


def _number(value, digits=4):
    return None if value is None else round(float(value), digits)


def _result(hit: dict) -> dict:
    return {
        "rank": hit["rank"],
        "chunk_id": hit["chunk_id"],
        "document_id": hit["document_id"],
        "document_name": hit["document_name"],
        "page": hit["page"],
        "text": hit["text"],
        "text_length": len(hit["text"]),
        "score": _number(hit.get("score")),
        "retrieval_method": hit.get("retrieval_method"),
        "scores": {
            key: _number(hit.get(key))
            for key in (
                "lexical_score",
                "bm25_score",
                "semantic_score",
                "hybrid_score",
                "rerank_score",
            )
            if hit.get(key) is not None
        },
        "component_ranks": hit.get("component_ranks"),
        "component_scores": hit.get("component_scores"),
        "hybrid_rank": hit.get("hybrid_rank"),
    }


def _timed(runner, *args, **kwargs):
    started = time.perf_counter()
    try:
        results = runner(*args, **kwargs)
    except (semantic.SemanticUnavailable, rerank.RerankUnavailable) as exc:
        return {
            "available": False,
            "unavailable_reason": str(exc),
            "duration_ms": round((time.perf_counter() - started) * 1000, 1),
            "results": [],
        }
    return {
        "available": True,
        "duration_ms": round((time.perf_counter() - started) * 1000, 1),
        "results": results,
    }


def _run_semantic(db, query, top_k, rows):
    hits, _build = semantic.search(db, query, top_k, rows=rows, ensure=False)
    return hits


def _run_hybrid(db, query, top_k, rows, weights, depth):
    return hybrid.search(db, query, top_k, weights=weights, depth=depth)


def _run_hybrid_rerank(db, query, top_k, rows, weights, depth, rerank_candidates):
    candidates = hybrid.search(
        db, query, max(rerank_candidates, top_k), weights=weights, depth=depth
    )
    return rerank.rerank(query, candidates, top_k)


def compare(
    db,
    query: str,
    top_k: int = 5,
    method_ids: list[str] | None = None,
    weights: dict | None = None,
    rerank_candidates: int = 20,
) -> dict:
    requested = [method for method in (method_ids or METHOD_IDS) if method in METHOD_IDS]
    if not requested:
        requested = list(METHOD_IDS)
    weights = {**hybrid.DEFAULT_WEIGHTS, **(weights or {})}
    depth = max(top_k * 4, 20, rerank_candidates)

    total_chunks = db.query(func.count(Chunk.id)).scalar() or 0
    total_documents = db.query(func.count(Document.id)).scalar() or 0
    rows = scoped_chunks(db, query)

    # Build any missing vectors once, outside the per-method timings, so the
    # semantic number measures retrieval rather than a one-off index build.
    embedding_build = None
    embedding_error = None
    if set(requested) & {"semantic", "hybrid", "hybrid_rerank"}:
        try:
            embedding_build = semantic.ensure_embeddings(db)
        except semantic.SemanticUnavailable as exc:
            embedding_error = str(exc)

    runners = {
        "lexical": lambda: retrieve(db, query, top_k, 0.0, rows=rows),
        "bm25": lambda: bm25.search(db, query, top_k, rows=rows),
        "semantic": lambda: _run_semantic(db, query, top_k, rows),
        "hybrid": lambda: _run_hybrid(db, query, top_k, rows, weights, depth),
        "hybrid_rerank": lambda: _run_hybrid_rerank(
            db, query, top_k, rows, weights, depth, rerank_candidates
        ),
    }

    methods = []
    hits_by_method: dict[str, list[dict]] = {}
    for spec in METHOD_SPECS:
        if spec["id"] not in requested:
            continue
        outcome = _timed(runners[spec["id"]])
        entry = {
            **spec,
            "available": outcome["available"],
            "duration_ms": outcome["duration_ms"],
            "result_count": len(outcome["results"]),
            "results": [_result(hit) for hit in outcome["results"]],
        }
        if not outcome["available"]:
            entry["unavailable_reason"] = outcome["unavailable_reason"]
            if embedding_error and spec["id"] in {"semantic", "hybrid", "hybrid_rerank"}:
                entry["unavailable_reason"] = embedding_error
        else:
            hits_by_method[spec["id"]] = outcome["results"]
        methods.append(entry)

    available = [method for method in methods if method["available"]]
    overlap = []
    for index, left in enumerate(available):
        for right in available[index + 1 :]:
            left_ids = [hit["chunk_id"] for hit in hits_by_method[left["id"]]]
            right_ids = [hit["chunk_id"] for hit in hits_by_method[right["id"]]]
            shared = len(set(left_ids) & set(right_ids))
            union = len(set(left_ids) | set(right_ids))
            overlap.append(
                {
                    "a": left["id"],
                    "b": right["id"],
                    "shared_at_k": shared,
                    "k": top_k,
                    "overlap": round(shared / top_k, 3) if top_k else 0.0,
                    "jaccard": round(shared / union, 3) if union else 0.0,
                }
            )

    return {
        "query": query,
        "generated_at": datetime.now(UTC).isoformat(),
        "top_k": top_k,
        "corpus": {
            "documents": total_documents,
            "chunks": total_chunks,
            "scoped_chunks": len(rows),
            "period_filter_applied": len(rows) != total_chunks,
        },
        "config": {
            "rrf_k": hybrid.RRF_K,
            "weights": weights,
            "rerank_candidates": rerank_candidates,
            "embedding_model": semantic.MODEL_NAME,
            "rerank_model": rerank.MODEL_NAME,
            "lexical_threshold": 0.0,
            "identical_corpus": True,
        },
        "embeddings": {
            "build": embedding_build,
            "error": embedding_error,
            "status": semantic.embedding_status(db),
        },
        "methods": methods,
        "overlap": overlap,
        "notes": [
            "All methods ran on the same query, the same eligible chunks and the same top-K.",
            "Scores use different scales per method; compare ranks and passages, not raw numbers.",
            "No relevance labels exist for this corpus, so no method is declared more accurate here.",
        ],
    }
