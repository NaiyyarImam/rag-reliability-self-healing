"""Real ONNX sentence embeddings (FastEmbed, BAAI/bge-small-en-v1.5).

Vectors live in the additive ``chunk_embeddings`` table so a backfill can be
resumed after a crash or restart: every committed batch is durable, and only
chunks without a row for the active model are embedded next time.
"""

from __future__ import annotations

import time
from datetime import datetime, UTC

import numpy as np
from sqlalchemy import func

from ..models import Chunk, ChunkEmbedding

MODEL_NAME = "BAAI/bge-small-en-v1.5"
DIMENSION = 384

_model = None
_model_error: str | None = None
_model_load_ms: float | None = None


class SemanticUnavailable(RuntimeError):
    """Raised when the embedding model or stored vectors are unavailable."""


def _get_model():
    global _model, _model_error, _model_load_ms
    if _model is not None:
        return _model
    if _model_error:
        raise SemanticUnavailable(_model_error)
    started = time.perf_counter()
    try:
        from fastembed import TextEmbedding

        _model = TextEmbedding(MODEL_NAME)
    except Exception as exc:  # model not cached, offline, or onnxruntime missing
        _model_error = (
            f"Semantic model {MODEL_NAME} could not be loaded: {type(exc).__name__}: {exc}"
        )
        raise SemanticUnavailable(_model_error) from exc
    _model_load_ms = round((time.perf_counter() - started) * 1000, 1)
    return _model


def model_info() -> dict:
    return {
        "name": MODEL_NAME,
        "dimension": DIMENSION,
        "loaded": _model is not None,
        "load_ms": _model_load_ms,
        "error": _model_error,
    }


def _passage_vectors(texts: list[str]) -> list[np.ndarray]:
    model = _get_model()
    encode = getattr(model, "passage_embed", None) or model.embed
    return [np.asarray(vector, dtype=np.float32) for vector in encode(texts)]


def _query_vector(query: str) -> np.ndarray:
    model = _get_model()
    encode = getattr(model, "query_embed", None) or model.embed
    return np.asarray(next(iter(encode([query]))), dtype=np.float32)


def _decode(blob: bytes) -> np.ndarray:
    return np.frombuffer(blob, dtype=np.float32)


def _embedded_ids(db, model: str) -> set[str]:
    return {row[0] for row in db.query(ChunkEmbedding.chunk_id).filter(ChunkEmbedding.model == model)}


def ensure_embeddings(db, batch_size: int = 64, chunk_ids: list[str] | None = None) -> dict:
    """Embed every chunk that has no vector for the active model, in batches.

    Each batch is committed before the next one starts, so an interrupted
    backfill loses at most one batch and resumes from the durable rows.
    """
    started = time.perf_counter()
    query = db.query(Chunk)
    if chunk_ids is not None:
        query = query.filter(Chunk.id.in_(chunk_ids))
    chunks = query.all()
    present = _embedded_ids(db, MODEL_NAME)
    missing = [chunk for chunk in chunks if chunk.id not in present]
    batches = 0
    embedded_now = 0
    length = max(1, min(batch_size, 256))
    for start in range(0, len(missing), length):
        batch = missing[start : start + length]
        vectors = _passage_vectors([chunk.text for chunk in batch])
        for chunk, vector in zip(batch, vectors):
            db.merge(
                ChunkEmbedding(
                    chunk_id=chunk.id,
                    model=MODEL_NAME,
                    dim=int(vector.shape[0]),
                    vector=vector.tobytes(),
                    created_at=datetime.now(UTC),
                )
            )
        db.commit()
        batches += 1
        embedded_now += len(batch)
    return {
        "model": MODEL_NAME,
        "dimension": DIMENSION,
        "total_chunks": len(chunks),
        "embedded_now": embedded_now,
        "remaining": len(chunks) - len(present) - embedded_now,
        "batches": batches,
        "duration_ms": round((time.perf_counter() - started) * 1000, 1),
        "model_load_ms": _model_load_ms,
    }


def embedding_status(db) -> dict:
    total = db.query(func.count(Chunk.id)).scalar() or 0
    embedded = (
        db.query(func.count(ChunkEmbedding.chunk_id))
        .join(Chunk, Chunk.id == ChunkEmbedding.chunk_id)
        .filter(ChunkEmbedding.model == MODEL_NAME)
        .scalar()
        or 0
    )
    last = (
        db.query(func.max(ChunkEmbedding.created_at))
        .filter(ChunkEmbedding.model == MODEL_NAME)
        .scalar()
    )
    return {
        **model_info(),
        "total_chunks": total,
        "embedded_chunks": embedded,
        "remaining_chunks": max(0, total - embedded),
        "coverage": round(embedded / total, 4) if total else 0.0,
        "last_embedded_at": last.isoformat() if last else None,
    }


def search(db, query: str, top_k: int, rows=None, ensure: bool = True):
    build = None
    if ensure:
        build = ensure_embeddings(db)
    stored = (
        db.query(ChunkEmbedding)
        .filter(ChunkEmbedding.model == MODEL_NAME)
        .all()
    )
    if not stored:
        raise SemanticUnavailable(
            "No stored embeddings exist for this corpus. Run the embedding backfill first."
        )
    vectors = np.vstack([_decode(row.vector) for row in stored])
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    matrix = vectors / np.maximum(norms, 1e-9)
    query_vector = _query_vector(query)
    query_norm = np.linalg.norm(query_vector)
    if query_norm == 0:
        return [], build
    scores = matrix @ (query_vector / query_norm)

    allowed = None if rows is None else {chunk.id for chunk in rows}
    from ..models import Chunk as ChunkModel

    ids = [row.chunk_id for row in stored]
    lookup = {
        chunk.id: chunk
        for chunk in db.query(ChunkModel).filter(ChunkModel.id.in_(ids)).all()
    }
    ranked = []
    for position, row in enumerate(stored):
        if allowed is not None and row.chunk_id not in allowed:
            continue
        chunk = lookup.get(row.chunk_id)
        if chunk is None:
            continue
        ranked.append((float(scores[position]), chunk))
    ranked.sort(key=lambda item: item[0], reverse=True)

    hits = []
    for value, chunk in ranked[:top_k]:
        hits.append(
            {
                "chunk_id": chunk.id,
                "document_id": chunk.document_id,
                "document_name": chunk.document.name,
                "page": chunk.page,
                "text": chunk.text,
                "score": round(value, 4),
                "semantic_score": round(value, 4),
                "retrieval_method": "semantic",
            }
        )
    for position, hit in enumerate(hits):
        hit["rank"] = position + 1
    return hits, build
