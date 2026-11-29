"""CP3-D tests: claim-specific, bounded recovery and explainable decisions."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import main as main_module
from app.db import Base, get_db
from app.main import app
from app.models import Chunk, Claim, Document, QueryRun, RecoveryAttempt, RunDecision
from app.services import claims as C
from app.services import recovery


def chunk(cid, doc, text, page=1, rank=1, method="lexical", score=0.5):
    return {
        "chunk_id": cid,
        "document_id": doc,
        "document_name": doc,
        "page": page,
        "text": text,
        "rank": rank,
        "retrieval_method": method,
        "score": score,
    }


def make_claim(text, existing):
    claim = C.verify_all(C.decompose(text)["claims"], existing)["claims"][0]
    claim["id"] = "claim-1"
    return claim


def budget(**overrides):
    values = dict(
        max_attempts=2,
        max_chunks=8,
        max_seconds=10.0,
        min_evidence=0.6,
        started=0.0,
        clock=lambda: 0.0,
    )
    values.update(overrides)
    return recovery.RecoveryBudget(**values)


POLICY = chunk(
    "policy-1",
    "policy.txt",
    "The attendance requirement is 80 percent of scheduled teaching sessions.",
)
LIBRARY = chunk(
    "library-1",
    "library.txt",
    "The library opens at dawn on Sundays for postgraduate students.",
)


# --------------------------------------------------------------------------- #
# Targeted query and retrieval methods
# --------------------------------------------------------------------------- #


def test_recovery_query_is_derived_from_the_claim_not_a_fixed_suffix():
    claim = make_claim("The library opens at dawn on Sundays.", [POLICY])
    first, strategy = recovery.targeted_query(claim, "Which postgraduate library opens at dawn?")
    assert "library opens at dawn" in first
    assert "postgraduate" in first
    assert first != "When does the library open? policy attendance requirement"
    assert strategy == "claim_terms+question_context"


def test_later_attempt_adds_numeric_and_version_context():
    claim = make_claim(
        "Students must attend at least 80% of scheduled teaching sessions in each course during academic session 2025–2026.",
        [chunk("old", "old.txt", "Academic session 2024–2025: attendance of 75% is required.")],
    )
    claim["status"] = "CONTRADICTED"
    query, strategy = recovery.targeted_query(claim, "attendance requirement", attempt=2)
    assert strategy == "claim_terms+version_context"
    assert "80%" in query or "80" in query
    assert "2025" in query


def test_bm25_recovery_mode_uses_the_existing_bm25_index():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    db.add(Document(id="d", name="policy.txt", status="processed", chunk_count=1))
    db.add(Chunk(id="c", document_id="d", page=1, vector="{}", text=POLICY["text"]))
    db.commit()

    hits, note = recovery.search(db, "attendance requirement", 3, mode="bm25")
    assert note is None
    assert hits and hits[0]["chunk_id"] == "c"
    assert hits[0]["retrieval_method"] == "bm25"
    db.close()


def test_semantic_recovery_mode_calls_semantic_retrieval(monkeypatch):
    calls = []

    def fake_semantic(db, query, k, rows=None, ensure=True):
        calls.append((query, k, ensure))
        return [LIBRARY], {"embedded_now": 0}

    monkeypatch.setattr(recovery.semantic, "search", fake_semantic)
    hits, note = recovery.search(object(), "library hours", 4, mode="semantic")
    assert hits == [LIBRARY] and note is None
    assert calls == [("library hours", 4, True)]


def test_hybrid_recovery_mode_uses_hybrid_rrf(monkeypatch):
    def fake_hybrid(db, query, k, weights=None, depth=None):
        return [POLICY]

    monkeypatch.setattr(recovery.hybrid, "search", fake_hybrid)
    hits, note = recovery.search(object(), "attendance", 4, mode="hybrid")
    assert hits == [POLICY] and note is None


def test_hybrid_rerank_falls_back_without_claiming_rerank_succeeded(monkeypatch):
    monkeypatch.setattr(recovery.hybrid, "search", lambda *a, **k: [POLICY])

    def unavailable(*args, **kwargs):
        raise recovery.rerank.RerankUnavailable("model not installed")

    monkeypatch.setattr(recovery.rerank, "rerank", unavailable)
    hits, note = recovery.search(object(), "attendance", 4, mode="hybrid_rerank")
    assert hits == [POLICY]
    assert note and note.startswith("rerank_unavailable")


# --------------------------------------------------------------------------- #
# One claim at a time, with duplicate and budget controls
# --------------------------------------------------------------------------- #


def test_successful_recovery_reverifies_the_same_claim(monkeypatch):
    claim = make_claim("The library opens at dawn on Sundays.", [POLICY])
    event = recovery.recover_claim(
        None,
        claim,
        [POLICY],
        "When does the library open?",
        budget(),
        search_fn=lambda db, query, k: [LIBRARY],
    )
    assert event is not None
    assert event["claim_id"] == "claim-1"
    assert event["before_status"] == "INSUFFICIENT"
    assert event["after_status"] == "SUPPORTED"
    assert event["recovered"] is True
    assert event["failure_reason"] is None
    assert event["added_chunk_ids"] == ["library-1"]
    assert event["after"]["id"] == "claim-1"


def test_failed_recovery_keeps_the_original_claim(monkeypatch):
    claim = make_claim("The library opens at dawn on Sundays.", [POLICY])
    unrelated = chunk("fees", "fees.txt", "Tuition fees are payable by 15 March 2025.")
    event = recovery.recover_claim(
        None,
        claim,
        [POLICY],
        "When does the library open?",
        budget(max_attempts=1),
        search_fn=lambda db, query, k: [unrelated],
    )
    assert event["recovered"] is False
    assert event["after_status"] == "INSUFFICIENT"
    assert event["failure_reason"] == "insufficient_after_recovery"
    assert event["before"]["text"] == claim["text"]


def test_contradictory_recovery_records_both_sides():
    claim = make_claim(
        "Students must attend at least 80% of scheduled teaching sessions in each course during academic session 2025–2026.",
        [POLICY],
    )
    conflicting = chunk(
        "conflict",
        "policy-draft.txt",
        "Academic session 2025–2026: Students must attend at least 75% of scheduled teaching sessions in each course.",
    )
    event = recovery.recover_claim(
        None,
        claim,
        [POLICY],
        "attendance requirement",
        budget(),
        search_fn=lambda db, query, k: [conflicting],
    )
    assert event["after_status"] == "CONTRADICTED"
    assert event["failure_reason"] == "contradiction_unresolved"
    assert event["after"]["contradicting_evidence"][0]["chunk_id"] == "conflict"


def test_duplicate_evidence_is_excluded_from_the_chunk_budget():
    existing = [POLICY]
    duplicate = chunk("policy-copy", "policy-copy.txt", POLICY["text"])
    added, annotated, duplicates = recovery.dedupe_additions(existing, [duplicate, LIBRARY], 4)
    assert [row["chunk_id"] for row in added] == ["library-1"]
    assert duplicates == 1
    assert annotated[0]["duplicate"] is True
    assert annotated[1]["added"] is True


def test_duplicate_only_recovery_is_recorded_as_failure():
    claim = make_claim("The library opens at dawn on Sundays.", [POLICY])
    event = recovery.recover_claim(
        None,
        claim,
        [POLICY],
        "library",
        budget(),
        search_fn=lambda db, query, k: [POLICY],
    )
    assert event["added_chunk_ids"] == []
    assert event["recovered"] is False
    assert event["failure_reason"] == "duplicate_evidence_only"
    assert event["duplicates_excluded"] == 1


def test_maximum_additional_chunks_is_enforced():
    claim = make_claim("The library opens at dawn on Sundays.", [])
    candidates = [
        LIBRARY,
        chunk("other-1", "other.txt", "The library opens at dawn on Sundays in the east wing."),
        chunk("other-2", "other2.txt", "The library opens at dawn on Sundays for staff."),
    ]
    event = recovery.recover_claim(
        None,
        claim,
        [],
        "library",
        budget(max_chunks=1),
        search_fn=lambda db, query, k: candidates,
    )
    assert len(event["added_chunk_ids"]) == 1
    assert any(row.get("budget_capped") for row in event["retrieved"])


def test_attempt_limit_prevents_a_second_call():
    claim = make_claim("The library opens at dawn on Sundays.", [POLICY])
    limit = budget(max_attempts=1)
    first = recovery.recover_claim(None, claim, [POLICY], "library", limit, search_fn=lambda *a: [LIBRARY])
    second = recovery.recover_claim(None, claim, [POLICY], "library", limit, search_fn=lambda *a: [LIBRARY])
    assert first is not None
    assert second is None
    assert limit.attempts == 1
    assert limit.can_attempt() == (False, "attempt_limit")


def test_timeout_is_recorded_and_stops_retrieval():
    claim = make_claim("The library opens at dawn on Sundays.", [POLICY])
    ticks = iter([0.0, 0.0, 0.0, 10.0])
    timed = recovery.RecoveryBudget(
        max_attempts=2,
        max_chunks=8,
        max_seconds=5.0,
        min_evidence=0.6,
        started=0.0,
        clock=lambda: next(ticks, 10.0),
    )
    event = recovery.recover_claim(None, claim, [POLICY], "library", timed, search_fn=lambda *a: [LIBRARY])
    assert event["failure_reason"] == "timeout"
    assert timed.attempts == 1


def test_retrieval_model_failure_is_recorded_without_crashing():
    claim = make_claim("The library opens at dawn on Sundays.", [POLICY])

    def broken(*args, **kwargs):
        raise RuntimeError("embedding model failed")

    event = recovery.recover_claim(None, claim, [POLICY], "library", budget(), search_fn=broken)
    assert event["recovered"] is False
    assert "retrieval_error" in event["failure_reason"]
    assert "embedding model failed" in event["failure_reason"]


# --------------------------------------------------------------------------- #
# Explicit decisions
# --------------------------------------------------------------------------- #


def test_decision_returns_when_all_claims_meet_the_threshold():
    claim = make_claim("The attendance requirement is 80 percent.", [POLICY])
    assert claim["status"] == "SUPPORTED"
    result = recovery.decide([claim], budget())
    assert result["decision"] == "RETURN"
    assert "threshold" in result["reason"]


def test_decision_recovers_while_budget_remains():
    claim = make_claim("The library opens at dawn on Sundays.", [POLICY])
    result = recovery.decide([claim], budget(max_attempts=2))
    assert result["decision"] == "RECOVER"
    assert result["budget"]["remaining_attempts"] == 2


def test_decision_abstains_when_budget_is_exhausted():
    claim = make_claim("The library opens at dawn on Sundays.", [POLICY])
    exhausted = budget(max_attempts=1, attempts=1)
    result = recovery.decide([claim], exhausted)
    assert result["decision"] == "ABSTAIN"
    assert "attempt limit" in result["reason"]


def test_supported_claim_below_threshold_is_not_returned():
    claim = make_claim("The attendance requirement is 80 percent.", [POLICY])
    strict = budget(min_evidence=1.0)
    result = recovery.decide([claim], strict)
    assert result["decision"] in ("RECOVER", "ABSTAIN")
    assert result["decision"] != "RETURN"


def test_final_decision_never_emits_recover():
    claim = make_claim("The library opens at dawn on Sundays.", [POLICY])
    result = recovery.final_decision([claim], budget(max_attempts=5))
    assert result["decision"] == "ABSTAIN"
    assert result["claim_outcomes"][0]["claim_id"] == "claim-1"


# --------------------------------------------------------------------------- #
# Pipeline + persistence
# --------------------------------------------------------------------------- #


@pytest.fixture()
def recovery_client(monkeypatch):
    from app.services import pipeline as pipeline_module

    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    setup = Session()
    setup.add(Document(id="policy-doc", name="policy.txt", status="processed", chunk_count=1))
    setup.add(Chunk(id="policy-1", document_id="policy-doc", page=1, vector="{}", text=POLICY["text"]))
    setup.add(Document(id="library-doc", name="library.txt", status="processed", chunk_count=1))
    setup.add(Chunk(id="library-1", document_id="library-doc", page=2, vector="{}", text=LIBRARY["text"]))
    setup.commit()
    setup.close()

    fake_context = {
        "relevant": True,
        "sufficient": True,
        "query_term_coverage": 1.0,
        "duplicate_chunks": 0,
        "dated_sources_present": True,
        "requested_years": [],
        "missing_years": [],
        "date_gap": False,
        "contradiction_candidates": [],
        "limitations": "test fixture",
    }
    monkeypatch.setattr(pipeline_module, "fetch", lambda db, question, k: [POLICY])
    monkeypatch.setattr(pipeline_module, "validate_context", lambda question, chunks: fake_context)
    monkeypatch.setattr(pipeline_module, "generate", lambda *args, **kwargs: ("The library opens at dawn on Sundays.", "demo"))
    monkeypatch.setattr(recovery, "search", lambda db, query, k: [LIBRARY])

    def override():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override
    yield TestClient(app), Session
    app.dependency_overrides.clear()
    engine.dispose()


def test_recovery_and_final_decision_are_persisted_and_readable(recovery_client):
    client, Session = recovery_client
    response = client.post(
        "/api/ask",
        json={"question": "When does the library open?", "demo_mode": True, "top_k": 3},
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["validated"] is True
    assert result["final_decision"]["decision"] == "RETURN"
    assert result["recovery_events"] and result["recovery_events"][0]["query"]

    stored = client.get(f"/api/runs/{result['id']}/recovery").json()
    assert stored["run"]["id"] == result["id"]
    assert len(stored["attempts"]) == 1
    assert stored["attempts"][0]["added_chunk_ids"] == ["library-1"]
    assert stored["decision"]["decision"] == "RETURN"
    assert stored["claims"][0]["supporting_evidence"][0]["document_name"] == "library.txt"

    latest = client.get("/api/recovery/latest").json()
    assert latest["run"]["id"] == result["id"]
    runs = client.get("/api/recovery/runs").json()
    assert runs[0]["decision"] == "RETURN" and runs[0]["attempts"] == 1

    attempt_claim_id = result["recovery_events"][0]["claim_id"]
    with Session() as db:
        assert db.query(RecoveryAttempt).count() == 1
        assert db.get(Claim, attempt_claim_id) is not None
        assert db.query(RecoveryAttempt).one().claim_id == attempt_claim_id
        assert db.query(RunDecision).one().decision == "RETURN"

    stats = client.get("/api/stats").json()
    assert stats["recovery_attempts"] == 1
    assert stats["successful_recoveries"] == 1
    assert stats["failed_recoveries"] == 0
    assert stats["abstentions"] == 0
    assert stats["final_decision_distribution"] == [{"decision": "RETURN", "count": 1}]
    assert stats["metric_definitions"]["successful_recoveries"]


def test_regenerated_attempt_claim_is_persisted_as_an_audit_snapshot(recovery_client):
    """A live regeneration may replace the claim set; the attempt reference must stay valid."""
    _client, Session = recovery_client
    event = {
        "claim_id": "replaced-claim",
        "claim_text": "The library opens at dawn on Sundays.",
        "attempt_number": 1,
        "query": "library opens dawn Sundays",
        "query_strategy": "claim_terms+question_context",
        "retrieval_mode": "hybrid_rerank",
        "retrieved": [],
        "added_chunk_ids": ["library-1"],
        "before": {
            "index": 1,
            "source_sentence": "The library opens at dawn on Sundays.",
            "method": "rule_based_evidence_v1",
            "explanation": "No passage established the claim.",
            "attributes": {},
        },
        "after": {},
        "before_status": "INSUFFICIENT",
        "after_status": "SUPPORTED",
        "before_strength": 0.1,
        "after_strength": 0.9,
        "recovered": True,
        "decision": "RETURN",
        "duration_ms": 12.0,
        "failure_reason": None,
        "budget": {},
    }
    with Session() as db:
        db.add(QueryRun(id="run-snapshot", question="When does the library open?", answer="Answer.", status="HIGH", recovery_attempts=1, validated=True))
        db.flush()
        main_module.persist_recovery(db, {"id": "run-snapshot", "recovery_events": [event]})
        db.commit()
        snapshot = db.get(Claim, "replaced-claim")
        assert snapshot is not None and snapshot.kind == main_module.ATTEMPT_SNAPSHOT_KIND
        assert db.query(RecoveryAttempt).one().claim_id == "replaced-claim"
        stored = main_module.stored_recovery(db.get(QueryRun, "run-snapshot"), db)
        assert stored["attempts"][0]["claim_text"] == event["claim_text"]
        assert stored["claims"] == []


def test_failed_pipeline_recovery_abstains_and_keeps_claims(monkeypatch):
    from app.services import pipeline as pipeline_module

    db_engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(db_engine)
    db = sessionmaker(bind=db_engine)()
    db.add(Document(id="d", name="policy.txt", status="processed", chunk_count=1))
    db.add(Chunk(id="c", document_id="d", page=1, vector="{}", text=POLICY["text"]))
    db.commit()

    fake_context = {
        "relevant": True, "sufficient": True, "query_term_coverage": 1.0,
        "duplicate_chunks": 0, "dated_sources_present": True, "requested_years": [],
        "missing_years": [], "date_gap": False, "contradiction_candidates": [],
        "limitations": "test fixture",
    }
    monkeypatch.setattr(pipeline_module, "validate_context", lambda q, c: fake_context)
    monkeypatch.setattr(pipeline_module, "fetch", lambda *a: [POLICY])
    monkeypatch.setattr(pipeline_module, "generate", lambda *a, **k: ("The library opens at dawn on Sundays.", "demo"))
    monkeypatch.setattr(recovery, "search", lambda *a, **k: [chunk("unrelated", "fees.txt", "Fees are due.")])
    previous = pipeline_module.settings.max_recovery_attempts
    try:
        pipeline_module.settings.max_recovery_attempts = 1
        result = pipeline_module.ask(db, "When does the library open?", True, 3)
    finally:
        pipeline_module.settings.max_recovery_attempts = previous

    assert result["validated"] is False
    assert result["final_decision"]["decision"] == "ABSTAIN"
    assert result["claims"] and result["claims"][0]["status"] == "INSUFFICIENT"
    assert result["answer"].startswith("Abstain:")
    assert result["recovery_attempts"] == 1
    db.close()


# --------------------------------------------------------------------------- #
# Migration
# --------------------------------------------------------------------------- #


def test_migration_creates_recovery_tables_and_is_idempotent(tmp_path, monkeypatch):
    import sqlite3
    from app.services import migration

    database = tmp_path / "migration.db"
    monkeypatch.setenv("RAGFLOW_BACKUP_DIR", str(tmp_path / "backups"))
    engine = create_engine(f"sqlite:///{database}")
    Base.metadata.create_all(engine)
    first = migration.run_migrations(engine)
    second = migration.run_migrations(engine)
    assert first["already_current"] is False
    assert first["schema_version_after"] == migration.SCHEMA_VERSION == 3
    assert first["data_preserved"] is True
    assert second["already_current"] is True
    connection = sqlite3.connect(database)
    try:
        tables = {row[0] for row in connection.execute("select name from sqlite_master where type='table'")}
        assert {"recovery_attempts", "run_decisions"} <= tables
        assert {row[1] for row in connection.execute("pragma table_info(recovery_attempts)")} >= {
            "claim_id", "query", "retrieved_json", "before_status", "after_status",
            "failure_reason", "budget_json",
        }
    finally:
        connection.close()
    engine.dispose()
