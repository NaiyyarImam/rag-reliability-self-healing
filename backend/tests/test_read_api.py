"""Regression tests for the additive CP3-A read endpoints.

These use an isolated in-memory database so they never touch the real
``ragflow.db`` or its documents, chunks and run history.
"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db import Base, get_db
from app.main import app
from app.models import Chunk, Document, QueryRun


@pytest.fixture()
def client():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = TestingSession()

    session.add(Document(id="doc-1", name="policy.pdf", status="processed", chunk_count=2))
    session.add_all(
        [
            Chunk(id="chunk-2", document_id="doc-1", text="second page text", page=2, vector="{}"),
            Chunk(id="chunk-1", document_id="doc-1", text="first page text", page=1, vector="{}"),
        ]
    )
    session.add_all(
        [
            QueryRun(id="run-1", question="q1", answer="a1", status="HIGH", recovery_attempts=2, validated=True),
            QueryRun(id="run-2", question="q2", answer="a2", status="INSUFFICIENT EVIDENCE", recovery_attempts=0, validated=False),
            QueryRun(id="run-3", question="q3", answer="a3", status="LOW", recovery_attempts=1, validated=False),
        ]
    )
    session.commit()

    def override():
        yield session

    app.dependency_overrides[get_db] = override
    yield TestClient(app)
    app.dependency_overrides.clear()
    session.close()


def test_stats_exposes_only_derived_counters(client):
    body = client.get("/api/stats").json()

    assert body["documents"] == 1
    assert body["chunks"] == 2
    assert body["queries"] == 3
    assert body["successful_validations"] == 1
    assert body["recovery_attempts"] == 3
    assert body["insufficient_evidence"] == 1
    # Additive fields derived from the same rows.
    assert body["successful_recoveries"] == 1
    assert body["conflicted_runs"] == 1
    assert body["average_chunks_per_document"] == 2.0
    assert body["latest_run_at"] is not None
    assert {row["status"]: row["count"] for row in body["status_breakdown"]} == {
        "HIGH": 1,
        "INSUFFICIENT EVIDENCE": 1,
        "LOW": 1,
    }
    # Claim totals are not persisted, so they must not be reported.
    assert "claims_verified" not in body
    assert "unsupported_claims" not in body


def test_document_detail_returns_page_ordered_chunks(client):
    body = client.get("/api/documents/doc-1").json()

    assert body["name"] == "policy.pdf"
    assert body["chunk_count"] == 2
    assert [chunk["page"] for chunk in body["chunks"]] == [1, 2]
    assert body["chunks"][0]["text"] == "first page text"
    assert body["chunks"][0]["position"] == 1
    assert body["chunks"][1]["characters"] == len("second page text")


def test_document_detail_missing_document_is_404(client):
    response = client.get("/api/documents/does-not-exist")
    assert response.status_code == 404
    assert response.json()["detail"] == "Document not found"
