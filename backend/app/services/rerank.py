"""Local cross-encoder reranking (ONNX, Xenova/ms-marco-MiniLM-L-6-v2).

The reranker reorders already-retrieved candidates using a query/passage pair
scored jointly by the model. Scores are raw model logits: they are comparable
inside one query only, never across queries or against BM25/cosine values.
"""

from __future__ import annotations

import time

MODEL_NAME = "Xenova/ms-marco-MiniLM-L-6-v2"

_model = None
_model_error: str | None = None
_model_load_ms: float | None = None


class RerankUnavailable(RuntimeError):
    """Raised when the local cross-encoder cannot be loaded."""


def _get_model():
    global _model, _model_error, _model_load_ms
    if _model is not None:
        return _model
    if _model_error:
        raise RerankUnavailable(_model_error)
    started = time.perf_counter()
    try:
        from fastembed.rerank.cross_encoder import TextCrossEncoder

        _model = TextCrossEncoder(MODEL_NAME)
    except Exception as exc:
        _model_error = (
            f"Rerank model {MODEL_NAME} could not be loaded: {type(exc).__name__}: {exc}"
        )
        raise RerankUnavailable(_model_error) from exc
    _model_load_ms = round((time.perf_counter() - started) * 1000, 1)
    return _model


def model_info() -> dict:
    return {
        "name": MODEL_NAME,
        "loaded": _model is not None,
        "load_ms": _model_load_ms,
        "error": _model_error,
    }


def rerank(query: str, hits: list[dict], top_n: int) -> list[dict]:
    if not hits:
        return []
    model = _get_model()
    scores = list(model.rerank(query, [hit["text"] for hit in hits]))
    rescored = []
    for hit, score in zip(hits, scores):
        rescored.append({**hit, "rerank_score": round(float(score), 4)})
    rescored.sort(key=lambda hit: hit["rerank_score"], reverse=True)
    output = []
    for position, hit in enumerate(rescored[:top_n]):
        output.append(
            {
                **hit,
                "score": hit["rerank_score"],
                "retrieval_method": "hybrid+rerank",
                "rank": position + 1,
                "hybrid_rank": hit.get("rank"),
            }
        )
    return output
