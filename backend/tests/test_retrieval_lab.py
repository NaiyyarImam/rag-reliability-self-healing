"""CP3-B retrieval tests: BM25 maths, RRF fusion, semantic storage, migration
and the comparison API contract.

The ONNX models are exercised by the manual verification run; these tests use
synthetic vectors and the lightweight lexical/BM25 paths so the suite stays fast
and does not need a model download.
"""

import sqlite3

import numpy as np
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db import Base
from app.models import Chunk, ChunkEmbedding, Document
from app.services import bm25, comparison, hybrid, migration, semantic


def setup_db():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()


def add_doc(db, document_id, name, texts, pages=None):
    db.add(Document(id=document_id, name=name, status="processed", chunk_count=len(texts)))
    for index, text in enumerate(texts):
        db.add(
            Chunk(
                id=f"{document_id}-{index + 1}",
                document_id=document_id,
                text=text,
                page=(pages or [None] * len(texts))[index],
                vector="{}",
            )
        )
    db.commit()


def test_bm25_prefers_shorter_passage_at_equal_term_frequency():
    db = setup_db()
    filler = " ".join(["filler"] * 80)
    add_doc(db, "short", "short.txt", ["attendance requirement policy"])
    add_doc(db, "long", "long.txt", [f"attendance requirement policy {filler}"])

    hits = bm25.search(db, "attendance requirement policy", 2)

    assert [hit["document_id"] for hit in hits] == ["short", "long"]
    assert hits[0]["bm25_score"] > hits[1]["bm25_score"]
    assert hits[0]["retrieval_method"] == "bm25"
    assert hits[0]["rank"] == 1


def test_bm25_idf_rewards_rare_terms():
    rows = [
        type("Row", (), {"text": "attendance scholarship"})(),
        type("Row", (), {"text": "attendance policy"})(),
        type("Row", (), {"text": "policy review"})(),
    ]
    index = bm25.BM25Index(rows)

    # "policy" appears in two of three chunks, "scholarship" in one.
    assert index.idf("scholarship") > index.idf("policy")
    # A term that appears nowhere still receives a positive smoothed IDF.
    assert index.idf("nonexistent") > index.idf("scholarship")


def test_bm25_returns_real_source_metadata_and_honours_top_k():
    db = setup_db()
    add_doc(
        db,
        "policy",
        "policy.pdf",
        ["attendance requirement is eighty percent", "unrelated library opening hours"],
        pages=[7, 9],
    )

    hits = bm25.search(db, "attendance requirement", 1)

    assert len(hits) == 1
    assert hits[0]["document_name"] == "policy.pdf"
    assert hits[0]["page"] == 7
    assert hits[0]["text"].startswith("attendance requirement")


def test_rrf_fusion_combines_ranks_with_weights():
    first = [
        {"chunk_id": "a", "rank": 1, "score": 0.9},
        {"chunk_id": "b", "rank": 2, "score": 0.5},
    ]
    second = [
        {"chunk_id": "b", "rank": 1, "score": 7.0},
        {"chunk_id": "c", "rank": 2, "score": 3.0},
    ]

    fused = hybrid.fuse([("lexical", first, 1.0), ("bm25", second, 1.0)], k=60)
    scores = {item[0]["chunk_id"]: item[1] for item in fused}

    assert scores["b"] == pytest.approx(1 / 62 + 1 / 61)
    assert scores["a"] == pytest.approx(1 / 61)
    assert fused[0][0]["chunk_id"] == "b"
    assert fused[0][2] == {"lexical": 2, "bm25": 1}

    weighted = hybrid.fuse([("lexical", first, 0.0), ("bm25", second, 2.0)], k=60)
    assert [item[0]["chunk_id"] for item in weighted] == ["b", "c"]


def test_hybrid_search_fuses_three_signals_into_ranked_hits(monkeypatch):
    db = setup_db()
    add_doc(db, "h", "hybrid.txt", ["attendance requirement policy"], pages=[3])

    monkeypatch.setattr(
        hybrid.semantic,
        "search",
        lambda *args, **kwargs: (
            [
                {
                    "chunk_id": "h-1",
                    "document_id": "h",
                    "document_name": "hybrid.txt",
                    "page": 3,
                    "text": "attendance requirement policy",
                    "score": 0.8,
                    "semantic_score": 0.8,
                    "retrieval_method": "semantic",
                    "rank": 1,
                }
            ],
            None,
        ),
    )

    hits = hybrid.search(db, "attendance requirement", 3)

    assert hits
    assert hits[0]["rank"] == 1
    assert hits[0]["retrieval_method"] == "hybrid"
    assert hits[0]["hybrid_score"] > 0
    assert set(hits[0]["component_ranks"]) == {"lexical", "bm25", "semantic"}


def test_semantic_backfill_is_resumable_and_search_uses_stored_vectors(monkeypatch):
    db = setup_db()
    add_doc(db, "sem", "sem.txt", ["alpha policy", "beta policy", "gamma policy"], pages=[1, 2, 3])
    calls = []

    def fake_vectors(texts):
        calls.append(list(texts))
        vectors = []
        for text in texts:
            vector = np.zeros(semantic.DIMENSION, dtype=np.float32)
            vector[0 if "alpha" in text else 1 if "beta" in text else 2] = 1.0
            vectors.append(vector)
        return vectors

    monkeypatch.setattr(semantic, "_passage_vectors", fake_vectors)

    first = semantic.ensure_embeddings(db, batch_size=2)
    assert first["embedded_now"] == 3 and first["remaining"] == 0
    assert first["batches"] == 2 and len(calls) == 2

    second = semantic.ensure_embeddings(db, batch_size=2)
    assert second["embedded_now"] == 0
    assert db.query(ChunkEmbedding).count() == 3

    query = np.zeros(semantic.DIMENSION, dtype=np.float32)
    query[2] = 1.0
    monkeypatch.setattr(semantic, "_query_vector", lambda text: query)
    hits, _build = semantic.search(db, "gamma", 2, ensure=False)

    assert hits[0]["chunk_id"] == "sem-3"
    assert hits[0]["semantic_score"] == pytest.approx(1.0, abs=1e-6)
    assert hits[0]["retrieval_method"] == "semantic"
    assert [hit["rank"] for hit in hits] == [1, 2]


def test_migration_is_idempotent_and_preserves_rows(tmp_path, monkeypatch):
    database = tmp_path / "fixture.db"
    monkeypatch.setenv("RAGFLOW_BACKUP_DIR", str(tmp_path / "backups"))
    engine = create_engine(f"sqlite:///{database}")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    add_doc(session, "doc", "doc.txt", ["one", "two"])
    session.close()
    before = migration.table_counts(database)

    first = migration.run_migrations(engine)
    second = migration.run_migrations(engine)

    assert first["already_current"] is False
    assert first["schema_version_after"] == migration.SCHEMA_VERSION
    assert first["backup"] and first["backup"]["verified"] is True
    assert first["data_preserved"] is True
    assert second["already_current"] is True
    assert second["backup"] is None

    after = migration.table_counts(database)
    for table in ("documents", "chunks"):
        assert after[table] == before[table]

    connection = sqlite3.connect(database)
    try:
        columns = {row[1] for row in connection.execute("pragma table_info(chunk_embeddings)")}
        assert columns == {"chunk_id", "model", "dim", "vector", "created_at"}
        claim_columns = {row[1] for row in connection.execute("pragma table_info(claims)")}
        assert {"id", "run_id", "ordinal", "status", "method", "explanation"} <= claim_columns
    finally:
        connection.close()


@pytest.fixture()
def comparison_client():
    from fastapi.testclient import TestClient

    from app.db import get_db
    from app.main import app

    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    add_doc(
        session,
        "d1",
        "attendance.pdf",
        ["Students must attend 75 percent of scheduled sessions in 2025-2026."],
        pages=[4],
    )
    add_doc(
        session,
        "d2",
        "exceptions.pdf",
        ["Medical exceptions require documented approval from the dean."],
        pages=[2],
    )

    def override():
        yield session

    app.dependency_overrides[get_db] = override
    yield TestClient(app), session
    app.dependency_overrides.clear()
    session.close()


def test_comparison_endpoint_reports_real_passages_for_each_method(comparison_client):
    client, _session = comparison_client
    response = client.post(
        "/api/retrieval/compare",
        json={"query": "75 percent scheduled sessions", "top_k": 2, "methods": ["lexical", "bm25"]},
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["config"]["identical_corpus"] is True
    assert body["corpus"]["chunks"] == 2
    assert [method["id"] for method in body["methods"]] == ["lexical", "bm25"]
    for method in body["methods"]:
        assert method["available"] is True
        assert method["result_count"] >= 1
        top = method["results"][0]
        assert top["rank"] == 1
        assert top["document_name"] == "attendance.pdf"
        assert top["page"] == 4
        assert top["text"].startswith("Students must attend 75 percent")
        assert top["retrieval_method"] == method["id"]
        assert top["score"] is not None
    assert any(pair["shared_at_k"] >= 1 for pair in body["overlap"])
    assert "no method is declared more accurate" in " ".join(body["notes"]).lower()


def test_comparison_endpoint_validates_input(comparison_client):
    client, _session = comparison_client

    assert client.post("/api/retrieval/compare", json={"query": "  "}).status_code == 400
    assert (
        client.post("/api/retrieval/compare", json={"query": "x", "top_k": 0}).status_code == 400
    )
    assert (
        client.post(
            "/api/retrieval/compare", json={"query": "x", "methods": ["telepathy"]}
        ).status_code
        == 400
    )


def test_retrieval_status_and_question_picker(comparison_client):
    client, session = comparison_client
    from app.models import QueryRun

    session.add(QueryRun(id="run", question="What is the attendance rule?", answer="a", status="HIGH"))
    session.commit()

    status = client.get("/api/retrieval/status")
    assert status.status_code == 200
    body = status.json()
    assert body["corpus"] == {"documents": 2, "chunks": 2}
    assert body["embeddings"]["total_chunks"] == 2
    assert body["config"]["retrieval_mode"] in {
        "lexical",
        "bm25",
        "semantic",
        "hybrid",
        "hybrid_rerank",
    }
    assert len(body["methods"]) == 5

    questions = client.get("/api/retrieval/questions").json()
    assert questions == [{"question": "What is the attendance rule?"}]


def test_pipeline_uses_the_configured_bm25_mode():
    from app.config import settings
    from app.services.pipeline import ask

    db = setup_db()
    add_doc(db, "p", "policy.txt", ["The attendance requirement is 80 percent of sessions."], pages=[1])
    previous = settings.retrieval_mode
    try:
        settings.retrieval_mode = "bm25"
        result = ask(db, "attendance requirement", True, 3)
    finally:
        settings.retrieval_mode = previous

    assert result["retrieval_mode"] == "bm25"
    assert result["chunks"] and result["chunks"][0]["retrieval_method"] == "bm25"


def test_pipeline_rerank_toggle_controls_hybrid_reranking(monkeypatch):
    from app.config import settings
    from app.services import pipeline

    db = setup_db()
    add_doc(db, "r", "policy.txt", ["attendance requirement is 80 percent"], pages=[1])
    base_hit = {
        "chunk_id": "r-1",
        "document_id": "r",
        "document_name": "policy.txt",
        "page": 1,
        "text": "attendance requirement is 80 percent",
        "score": 0.1,
        "retrieval_method": "hybrid",
        "rank": 1,
    }
    calls = []
    monkeypatch.setattr(pipeline.hybrid, "search", lambda *a, **k: [dict(base_hit)])
    monkeypatch.setattr(
        pipeline.rerank,
        "rerank",
        lambda question, hits, k: calls.append(question) or [dict(base_hit, rerank_score=1.0, retrieval_method="hybrid+rerank")],
    )
    previous_mode, previous_enabled = settings.retrieval_mode, settings.rerank_enabled
    try:
        settings.retrieval_mode = "hybrid"
        settings.rerank_enabled = False
        off = pipeline.fetch(db, "attendance", 3)
        assert calls == [] and off[0]["retrieval_method"] == "hybrid"

        settings.rerank_enabled = True
        on = pipeline.fetch(db, "attendance", 3)
        assert calls == ["attendance"] and on[0]["retrieval_method"] == "hybrid+rerank"
    finally:
        settings.retrieval_mode, settings.rerank_enabled = previous_mode, previous_enabled


def test_comparison_marks_semantic_unavailable_without_silent_fallback(comparison_client, monkeypatch):
    client, _session = comparison_client

    def unavailable(*_args, **_kwargs):
        raise semantic.SemanticUnavailable("model unavailable in this test")

    monkeypatch.setattr(comparison.semantic, "ensure_embeddings", unavailable)
    response = client.post(
        "/api/retrieval/compare", json={"query": "attendance", "methods": ["semantic"]}
    )

    assert response.status_code == 200
    method = response.json()["methods"][0]
    assert method["available"] is False
    assert "model unavailable" in method["unavailable_reason"]
    assert method["results"] == []
