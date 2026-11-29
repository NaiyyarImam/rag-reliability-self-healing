"""CP3-C tests: atomic decomposition, evidence-bound verification and persistence."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db import Base, get_db
from app.main import app
from app.models import Chunk, Document
from app.services import claims as C


def chunk(cid, doc, text, page=1, rank=1, method="lexical", score=0.5, doc_id=None):
    return {
        "chunk_id": cid,
        "document_id": doc_id or doc,
        "document_name": doc,
        "page": page,
        "text": text,
        "rank": rank,
        "retrieval_method": method,
        "score": score,
    }


POLICY_2025 = chunk(
    "k-2025",
    "2025_attendance_policy.txt",
    "2025 University Attendance Policy. Academic session: 2025–2026. "
    "Students must attend at least 80% of scheduled teaching sessions in each course.",
)
POLICY_2024 = chunk(
    "k-2024",
    "2024_attendance_policy.txt",
    "2024 University Attendance Policy. Academic session: 2024–2025. "
    "Students must attend at least 75% of scheduled teaching sessions in each course.",
    rank=2,
)


# --------------------------------------------------------------------------- #
# Decomposition
# --------------------------------------------------------------------------- #


def test_compound_sentence_yields_multiple_atomic_claims():
    result = C.decompose(
        "Students must attend at least 80% of scheduled teaching sessions and complete all assignments."
    )
    texts = [claim["text"] for claim in result["claims"]]
    assert len(texts) == 2
    assert "80%" in texts[0] and "complete all assignments" in texts[1]
    assert result["claims"][0]["source_sentence"].startswith("Students must attend")


def test_repeated_answer_passages_do_not_duplicate_claims():
    text = (
        "Students must attend at least 80% of scheduled teaching sessions. "
        "Students must attend at least 80% of scheduled teaching sessions."
    )
    repeated = chunk("k-2025-a", "2025_policy.txt", text)
    duplicated = chunk("k-2025-b", "2025_policy_copy.txt", text)
    verification = C.verify_all(
        C.decompose(text)["claims"], [repeated, duplicated]
    )
    assert len(verification["claims"]) == 1
    assert verification["claims"][0]["index"] == 1
    assert {row["chunk_id"] for row in verification["claims"][0]["supporting_evidence"]} == {
        "k-2025-a",
        "k-2025-b",
    }


def test_multiple_sentences_and_clause_boundaries_are_independent():
    result = C.decompose(
        "The policy applies to all students; documented medical exceptions may be considered by the dean. "
        "Fees must be paid by 15 March 2025."
    )
    texts = [claim["text"] for claim in result["claims"]]
    assert len(texts) == 3
    assert any("medical exceptions" in text for text in texts)
    assert any("Fees" in text for text in texts)


def test_questions_and_meta_text_are_excluded():
    result = C.decompose(
        "Deterministic demo mode: matching source excerpts are shown below; this mode does not perform LLM inference.\n\n"
        "Students must attend 80% of sessions. Is this policy final?"
    )
    assert len(result["claims"]) == 1
    assert "80%" in result["claims"][0]["text"]
    reasons = " ".join(item["reason"] for item in result["excluded"])
    assert "non-factual" in reasons


def test_numbers_dates_and_entities_are_attributed():
    result = C.decompose(
        "The University of Patna requires 80% attendance from September 2024 for the 2024–2025 session."
    )
    attrs = result["claims"][0]["attributes"]
    assert attrs["numbers"][0]["value"] == 80 and attrs["numbers"][0]["unit"] == "%"
    assert attrs["years"] == [2024, 2025]
    assert attrs["sessions"] == [[2024, 2025]]
    assert attrs["dates"][0]["month"] == "September"
    assert any("University" in entity for entity in attrs["entities"])


# --------------------------------------------------------------------------- #
# Verification
# --------------------------------------------------------------------------- #


def test_supported_claim_cites_retrieved_evidence_only():
    result = C.verify_all(
        C.decompose("Students must attend at least 80% of scheduled teaching sessions in each course.")["claims"],
        [POLICY_2025, POLICY_2024],
    )
    claim = result["claims"][0]
    assert claim["status"] == "SUPPORTED"
    assert claim["supporting_evidence"][0]["chunk_id"] == "k-2025"
    assert claim["supporting_evidence"][0]["document_name"] == "2025_attendance_policy.txt"
    assert claim["supporting_evidence"][0]["page"] == 1
    assert claim["evidence_strength"] > 0.8
    assert claim["method"] == "rule_based_evidence_v1"


def test_numeric_mismatch_in_same_session_is_contradicted_not_supported():
    claim = C.decompose(
        "Students must attend at least 80% of scheduled teaching sessions in each course "
        "during academic session 2025–2026."
    )["claims"]
    same_session = chunk(
        "k-2025-old",
        "2025_attendance_policy_draft.txt",
        "Academic session 2025–2026. Students must attend at least 75% of scheduled teaching sessions in each course.",
    )
    result = C.verify_all(claim, [same_session])["claims"][0]
    assert result["status"] == "CONTRADICTED"
    assert result["contradicting_evidence"][0]["chunk_id"] == "k-2025-old"
    assert "states 75%" in result["explanation"]


def test_undated_claim_is_not_contradicted_by_another_version():
    claim = C.decompose("Students must attend at least 80% of scheduled teaching sessions in each course.")["claims"]
    result = C.verify_all(claim, [POLICY_2024])["claims"][0]
    assert result["status"] == "INSUFFICIENT"
    assert result["contradicting_evidence"] == []
    assert result["version_differences"]


def test_unrelated_claim_is_insufficient():
    result = C.verify_all(C.decompose("The library opens at dawn on Sundays.")["claims"], [POLICY_2025])
    assert result["claims"][0]["status"] == "INSUFFICIENT"
    assert result["claims"][0]["supporting_evidence"] == []
    assert "lexical overlap alone" in result["claims"][0]["explanation"]


def test_different_document_versions_are_not_contradictions():
    claim = C.decompose("Students must attend at least 80% of sessions in the 2025–2026 academic session.")["claims"]
    result = C.verify_all(claim, [POLICY_2024])
    record = result["claims"][0]
    assert record["status"] in ("INSUFFICIENT", "CONTRADICTED")
    if record["status"] == "CONTRADICTED":
        # A cross-version numeric difference must not be called a contradiction
        # by the evidence-pair detector.
        conflicts = C.detect_evidence_conflicts([POLICY_2024, POLICY_2025])
        assert conflicts and all(conflict["is_contradiction"] is False for conflict in conflicts)


def test_evidence_conflict_same_session_is_contradiction():
    left = chunk("a", "policy-a.txt", "Academic session 2025–2026: attendance of 75% is required in each course.")
    right = chunk("b", "policy-b.txt", "Academic session 2025–2026: attendance of 80% is required in each course.")
    conflicts = C.detect_evidence_conflicts([left, right])
    numeric = [c for c in conflicts if c["kind"] == "numeric"]
    assert numeric and numeric[0]["is_contradiction"] is True
    assert numeric[0]["left_value"] == "75%" and numeric[0]["right_value"] == "80%"


def test_evidence_conflict_different_versions_is_reported_as_version():
    conflicts = C.detect_evidence_conflicts([POLICY_2024, POLICY_2025])
    versions = [c for c in conflicts if c["kind"] == "version"]
    assert versions and versions[0]["is_contradiction"] is False
    assert versions[0]["left"]["version"]["session"] == "2024–2025"
    assert versions[0]["right"]["version"]["session"] == "2025–2026"


def test_date_conflict_within_one_version_is_flagged():
    left = chunk(
        "a",
        "2025_policy_draft.txt",
        "The attendance policy for 2025 takes effect on 1 September 2025 and requires 80% attendance.",
    )
    right = chunk(
        "b",
        "2025_policy_final.txt",
        "The attendance policy for 2025 takes effect on 1 January 2026 and requires 80% attendance.",
    )
    conflicts = C.detect_evidence_conflicts([left, right])
    date_conflicts = [c for c in conflicts if c["kind"] == "date"]
    assert date_conflicts and date_conflicts[0]["is_contradiction"] is True


# --------------------------------------------------------------------------- #
# Model assistance
# --------------------------------------------------------------------------- #


def test_model_citations_are_validated_against_retrieved_evidence(monkeypatch):
    def fake_assist(verified, chunks):
        return {
            "1": {
                "status": "SUPPORTED",
                "evidence_ids": ["k-2025", "invented-chunk"],
                "explanation": "The passage states the 80% rule.",
            }
        }

    monkeypatch.setattr(C, "ollama_assist", fake_assist)
    result = C.verify_all(
        C.decompose("Students must attend at least 80% of scheduled teaching sessions in each course.")["claims"],
        [POLICY_2025],
        use_model=True,
    )
    record = result["claims"][0]
    assert record["method"] == "ollama_assisted"
    assert result["meta"]["invalid_citation_ids"] == ["invented-chunk"]
    cited = {row["chunk_id"] for row in record["supporting_evidence"]}
    assert cited == {"k-2025"}


def test_missing_ollama_keeps_deterministic_result(monkeypatch):
    import httpx

    def unreachable(*args, **kwargs):
        raise httpx.ConnectError("connection refused")

    monkeypatch.setattr(httpx, "post", unreachable)
    result = C.verify_all(
        C.decompose("Students must attend at least 80% of scheduled teaching sessions.")["claims"],
        [POLICY_2025],
        use_model=True,
    )
    assert result["claims"][0]["status"] == "SUPPORTED"
    assert result["claims"][0]["method"] == "rule_based_evidence_v1"
    assert "model assist unavailable" in result["meta"]["method"]
    assert "connection refused" in result["meta"]["model_error"]


def test_malformed_model_output_falls_back(monkeypatch):
    monkeypatch.setattr(C, "ollama_assist", lambda *a, **k: {"1": {"status": "MAYBE", "evidence_ids": []}})
    result = C.verify_all(
        C.decompose("Students must attend at least 80% of scheduled teaching sessions.")["claims"],
        [POLICY_2025],
        use_model=True,
    )
    assert result["claims"][0]["status"] == "SUPPORTED"
    assert result["claims"][0]["method"] == "rule_based_evidence_v1"


# --------------------------------------------------------------------------- #
# Persistence
# --------------------------------------------------------------------------- #


@pytest.fixture()
def client():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = Session()
    session.add(Document(id="doc-2025", name="2025_attendance_policy.txt", status="processed", chunk_count=1))
    session.add(
        Chunk(
            id="chunk-2025",
            document_id="doc-2025",
            page=3,
            vector="{}",
            text="2025 University Attendance Policy. Academic session: 2025–2026. "
            "Students must attend at least 80% of scheduled teaching sessions in each course.",
        )
    )
    session.commit()
    session.close()

    def override():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override
    yield TestClient(app)
    app.dependency_overrides.clear()


def test_claims_and_evidence_are_persisted_and_reloadable(client):
    run = client.post("/api/ask", json={"question": "What attendance is required?", "demo_mode": True, "top_k": 3}).json()
    assert run["claims"], "demo run should produce claims"
    assert all(claim["status"] in C.STATUSES for claim in run["claims"])

    stored = client.get(f"/api/runs/{run['id']}/verification").json()
    assert stored["run"]["id"] == run["id"]
    assert len(stored["claims"]) == len(run["claims"])
    assert stored["summary"]["total_claims"] == len(run["claims"])
    for claim in stored["claims"]:
        assert claim["source_sentence"]
        assert claim["method"]
        for evidence in claim["supporting_evidence"] + claim["contradicting_evidence"]:
            assert evidence["chunk_id"] == "chunk-2025"
            assert evidence["document_name"] == "2025_attendance_policy.txt"
            assert evidence["page"] == 3

    latest = client.get("/api/verification/latest").json()
    assert latest["run"]["id"] == run["id"]
    assert latest["summary"] == stored["summary"]


def test_persisted_evidence_never_references_unknown_chunks(client):
    run = client.post("/api/ask", json={"question": "attendance requirement", "demo_mode": True, "top_k": 2}).json()
    stored = client.get(f"/api/runs/{run['id']}/verification").json()
    cited = {
        evidence["chunk_id"]
        for claim in stored["claims"]
        for evidence in claim["supporting_evidence"] + claim["contradicting_evidence"]
    }
    assert cited <= {"chunk-2025"}


def test_scorecard_uses_stored_results(client):
    run = client.post("/api/ask", json={"question": "attendance", "demo_mode": True, "top_k": 2}).json()
    summary = run["claim_summary"]
    assert summary["total_claims"] == len(run["claims"])
    assert summary["supported"] == sum(1 for c in run["claims"] if c["status"] == "SUPPORTED")
    assert summary["insufficient"] == sum(1 for c in run["claims"] if c["status"] == "INSUFFICIENT")
    assert 0 <= summary["evidence_coverage"] <= 1
    assert summary["formulas"]["evidence_coverage"]
