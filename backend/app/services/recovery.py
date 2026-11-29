"""CP3-D: bounded, claim-specific recovery and the final decision engine.

The recovery loop targets one failed claim at a time, retrieves additional
passages with the existing advanced retriever, re-verifies that same claim
against the expanded set, and records exactly what changed. A live run may
regenerate its answer from the expanded evidence; the attempted claim is then
retained as an audit snapshot so the record still points at the exact claim.
A transparent decision then either returns the answer, asks for more retrieval
(while budget remains), or abstains. No heuristic score is treated as factual
correctness.
"""

from __future__ import annotations

import copy
import re
import time
from dataclasses import dataclass, field
from typing import Callable

from ..config import settings
from . import bm25, hybrid, rerank, semantic
from .claims import content_terms, verify_all
from .retrieval import retrieve

DECISIONS = ("RETURN", "RECOVER", "ABSTAIN")

# Words that describe the surrounding question rather than the distinctive
# content of a claim. They are removed from query expansion, not from the
# claim itself.
QUERY_FILLER = {
    "student", "students", "policy", "policies", "university", "college",
    "academic", "session", "sessions", "year", "years", "requirement",
    "requirements", "require", "requires", "required", "apply", "applies",
    "applied", "what", "which", "who", "when", "where", "why", "how", "does",
    "do", "must", "shall", "should", "least", "scheduled", "teaching",
    "course", "courses", "according", "document", "documents", "state",
    "states", "stated", "provide", "provides", "please", "tell", "about",
    "also", "per", "percent", "percentage",
}

CITATION_RE = re.compile(r"\[\d+\]\s*(?:Page\s+\d+\s+of\s+\d+)?", re.IGNORECASE)
SPACE_RE = re.compile(r"\s+")


@dataclass
class RecoveryBudget:
    """Hard bounds shared by every recovery action in one run."""

    max_attempts: int
    max_chunks: int
    max_seconds: float
    min_evidence: float
    # Recovery time starts at the first recovery opportunity, not when the
    # question was asked. Generation time must not consume the recovery budget.
    started: float | None = None
    clock: Callable[[], float] = field(default=time.monotonic)
    attempts: int = 0
    added_chunks: int = 0

    def begin(self) -> None:
        if self.started is None:
            self.started = self.clock()

    def elapsed_seconds(self) -> float:
        if self.started is None:
            return 0.0
        return max(0.0, self.clock() - self.started)

    def remaining_attempts(self) -> int:
        return max(0, self.max_attempts - self.attempts)

    def remaining_chunks(self) -> int:
        return max(0, self.max_chunks - self.added_chunks)

    def can_attempt(self) -> tuple[bool, str | None]:
        self.begin()
        if self.max_attempts <= 0:
            return False, "attempt_limit"
        if self.attempts >= self.max_attempts:
            return False, "attempt_limit"
        if self.added_chunks >= self.max_chunks:
            return False, "chunk_limit"
        if self.elapsed_seconds() >= self.max_seconds:
            return False, "time_limit"
        return True, None

    def snapshot(self) -> dict:
        return {
            "max_attempts": self.max_attempts,
            "attempts_used": self.attempts,
            "remaining_attempts": self.remaining_attempts(),
            "max_chunks": self.max_chunks,
            "chunks_added": self.added_chunks,
            "remaining_chunks": self.remaining_chunks(),
            "max_seconds": self.max_seconds,
            "elapsed_ms": round(self.elapsed_seconds() * 1000, 2),
            "min_evidence": self.min_evidence,
        }


def budget_from_settings(*, attempts: int = 0, chunks: int = 0, started: float | None = None) -> RecoveryBudget:
    return RecoveryBudget(
        max_attempts=max(0, int(settings.max_recovery_attempts)),
        max_chunks=max(0, int(settings.max_recovery_additional_chunks)),
        max_seconds=max(0.1, float(settings.max_recovery_seconds)),
        min_evidence=min(1.0, max(0.0, float(settings.min_evidence_threshold))),
        started=started,
        attempts=max(0, attempts),
        added_chunks=max(0, chunks),
    )


def _clean(text: str) -> str:
    return SPACE_RE.sub(" ", CITATION_RE.sub(" ", text or "")).strip()


def _norm_text(text: str) -> str:
    return SPACE_RE.sub(" ", re.sub(r"[^a-z0-9%]+", " ", (text or "").lower())).strip()


def _ordered_terms(text: str) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for term in re.findall(r"[a-z0-9]+", (text or "").lower()):
        if term in seen:
            continue
        seen.add(term)
        ordered.append(term)
    return ordered


def _version_phrase(evidence: list[dict]) -> str:
    labels: list[str] = []
    for row in evidence:
        version = row.get("version") or {}
        label = version.get("label") or ""
        effective = version.get("effective") or ""
        if label or effective:
            labels.append(" ".join(part for part in (label, effective) if part))
    return " / ".join(dict.fromkeys(labels))


def targeted_query(claim: dict, question: str, *, attempt: int = 1) -> tuple[str, str]:
    """Build a query from this claim, not from a fixed recovery suffix.

    Attempt one focuses on the claim's own distinctive terms and any question
    terms it does not already contain. Later attempts add the exact numeric
    values and the version/effective-date context of the conflicting evidence,
    which is useful for retrieving the opposite side of a policy dispute.
    """
    text = _clean(claim.get("text", ""))
    attrs = claim.get("attributes") or {}
    claim_terms = content_terms(text)
    question_terms = content_terms(question)
    extras = [term for term in _ordered_terms(question) if term in question_terms and term not in claim_terms and term not in QUERY_FILLER]
    parts = [text.rstrip(".")] if text else []
    if extras:
        parts.append(" ".join(dict.fromkeys(extras))[:160])

    sessions = attrs.get("sessions") or []
    years = attrs.get("years") or []
    if sessions:
        parts.append("academic session " + " ".join(f"{a} {b}" for a, b in sessions[:2]))
    elif years:
        parts.append(" ".join(str(year) for year in years[:3]))

    strategy = "claim_terms+question_context"
    if attempt > 1 or claim.get("status") == "CONTRADICTED":
        numeric = attrs.get("numbers") or []
        if numeric:
            parts.append(" ".join(str(item.get("raw", "")) for item in numeric[:4]))
        version = _version_phrase((claim.get("contradicting_evidence") or []) + (claim.get("supporting_evidence") or []))
        if version:
            parts.append(version[:180])
        strategy = "claim_terms+version_context"

    query = SPACE_RE.sub(" ", " ".join(parts)).strip()
    if not query:
        query = _clean(question)
    return query, strategy


def _search_weights() -> dict:
    return {
        "lexical": settings.hybrid_weight_lexical,
        "bm25": settings.hybrid_weight_bm25,
        "semantic": settings.hybrid_weight_semantic,
    }


def search(db, query: str, k: int, *, mode: str | None = None) -> tuple[list[dict], str | None]:
    """Retrieve recovery candidates with the existing advanced retrieval stack.

    ``hybrid_rerank`` is the default. If the local cross-encoder cannot load,
    the hybrid ranking is still returned and the fallback is recorded rather
    than silently pretending reranking happened.
    """
    chosen = mode or getattr(settings, "recovery_retrieval_mode", "hybrid_rerank")
    if chosen not in {"lexical", "bm25", "semantic", "hybrid", "hybrid_rerank"}:
        chosen = "hybrid_rerank"
    note = None
    if chosen == "lexical":
        return retrieve(db, query, k, 0.0), note
    if chosen == "bm25":
        return bm25.search(db, query, k), note
    if chosen == "semantic":
        hits, _build = semantic.search(db, query, k, ensure=True)
        return hits, note
    if chosen == "hybrid":
        return hybrid.search(db, query, k, weights=_search_weights()), note

    candidates = hybrid.search(
        db,
        query,
        max(k, settings.rerank_candidates),
        weights=_search_weights(),
    )
    if not settings.rerank_enabled:
        return candidates[:k], "rerank_disabled"
    try:
        return rerank.rerank(query, candidates, k), note
    except rerank.RerankUnavailable as exc:
        return candidates[:k], f"rerank_unavailable: {type(exc).__name__}: {exc}"


def dedupe_additions(
    existing: list[dict], candidates: list[dict], limit: int
) -> tuple[list[dict], list[dict], int]:
    """Keep only genuinely new passages; return (added, annotated, duplicate_count)."""
    seen_ids = {row.get("chunk_id") for row in existing}
    seen_text = {_norm_text(row.get("text", "")) for row in existing}
    added: list[dict] = []
    annotated: list[dict] = []
    duplicates = 0
    for candidate in candidates:
        chunk_id = candidate.get("chunk_id")
        normalized = _norm_text(candidate.get("text", ""))
        duplicate = not chunk_id or chunk_id in seen_ids or (normalized and normalized in seen_text)
        if duplicate:
            duplicates += 1
            annotated.append({**candidate, "added": False, "duplicate": True})
            continue
        if len(added) >= max(0, limit):
            annotated.append({**candidate, "added": False, "duplicate": False, "budget_capped": True})
            continue
        seen_ids.add(chunk_id)
        if normalized:
            seen_text.add(normalized)
        added.append(candidate)
        annotated.append({**candidate, "added": True, "duplicate": False})
    return added, annotated, duplicates


def claim_is_return_eligible(claim: dict, min_evidence: float) -> bool:
    return (
        claim.get("status") == "SUPPORTED"
        and float(claim.get("evidence_strength") or 0.0) >= min_evidence
    )


def _evidence_summary(rows: list[dict]) -> list[dict]:
    return [
        {
            "chunk_id": row.get("chunk_id"),
            "document_id": row.get("document_id"),
            "document_name": row.get("document_name"),
            "page": row.get("page"),
            "text": row.get("text"),
            "role": row.get("role"),
            "score": row.get("score"),
            "rank": row.get("rank"),
            "retrieval_method": row.get("retrieval_method"),
            "version": row.get("version"),
            "reason": row.get("reason"),
        }
        for row in rows or []
    ]


def claim_outcome(claim: dict) -> dict:
    return {
        "claim_id": claim.get("id"),
        "index": claim.get("index"),
        "text": claim.get("text"),
        "status": claim.get("status"),
        "strength": round(float(claim.get("evidence_strength") or 0.0), 3),
        "method": claim.get("method"),
        "explanation": claim.get("explanation"),
        "supporting_evidence": _evidence_summary(claim.get("supporting_evidence", [])),
        "contradicting_evidence": _evidence_summary(claim.get("contradicting_evidence", [])),
        "version_differences": claim.get("version_differences", []),
    }


def _claim_reason(claim: dict, min_evidence: float) -> str:
    status = claim.get("status")
    index = claim.get("index")
    strength = round(float(claim.get("evidence_strength") or 0.0), 3)
    if status == "CONTRADICTED":
        contradiction = (claim.get("contradicting_evidence") or [])[0] if claim.get("contradicting_evidence") else None
        support = (claim.get("supporting_evidence") or [])[0] if claim.get("supporting_evidence") else None
        if contradiction:
            left = (
                f"Claim {index} is contradicted by {contradiction.get('document_name')}"
                f"{' page ' + str(contradiction.get('page')) if contradiction.get('page') else ''}"
            )
            version = (contradiction.get("version") or {})
            if version.get("label") or version.get("effective"):
                left += f" ({version.get('label', '')} effective {version.get('effective', '')})"
            if support:
                left += (
                    f" while {support.get('document_name')}"
                    f"{' page ' + str(support.get('page')) if support.get('page') else ''} supports it"
                )
            return left + ". The engine does not choose either side."
        return f"Claim {index} has conflicting evidence; the engine does not choose either side."
    if status == "INSUFFICIENT":
        return f"Claim {index} remains insufficient: {claim.get('explanation') or 'no passage establishes it'}."
    if status == "SUPPORTED" and strength < min_evidence:
        return (
            f"Claim {index} is supported but its evidence strength {strength} is below the"
            f" configured minimum {round(min_evidence, 2)}."
        )
    return f"Claim {index} is not return-eligible."


def decide(
    claims: list[dict],
    budget: RecoveryBudget,
    *,
    recovery_possible: bool = True,
    forced_reason: str | None = None,
) -> dict:
    """RETURN, RECOVER or ABSTAIN from claim evidence and remaining budget."""
    outcomes = [claim_outcome(claim) for claim in claims]
    if forced_reason:
        return {
            "decision": "ABSTAIN",
            "reason": forced_reason,
            "claim_outcomes": outcomes,
            "budget": budget.snapshot(),
        }
    if not claims:
        return {
            "decision": "ABSTAIN",
            "reason": "No separately verifiable factual claim was produced; evidence was not treated as proof.",
            "claim_outcomes": outcomes,
            "budget": budget.snapshot(),
        }
    unresolved = [
        claim
        for claim in claims
        if not claim_is_return_eligible(claim, budget.min_evidence)
    ]
    if not unresolved:
        return {
            "decision": "RETURN",
            "reason": (
                f"All {len(claims)} claims are supported at or above the"
                f" {round(budget.min_evidence, 2)} evidence threshold; the answer is returned."
            ),
            "claim_outcomes": outcomes,
            "budget": budget.snapshot(),
        }
    can, blocker = budget.can_attempt()
    if can and recovery_possible and unresolved:
        return {
            "decision": "RECOVER",
            "reason": (
                f"{len(unresolved)} claim(s) are not return-eligible and recovery budget remains"
                f" ({budget.remaining_attempts()} attempt(s), {budget.remaining_chunks()} chunk(s))."
            ),
            "claim_outcomes": outcomes,
            "budget": budget.snapshot(),
        }
    reason = " ".join(_claim_reason(claim, budget.min_evidence) for claim in unresolved)
    if blocker == "attempt_limit":
        reason += f" Recovery stopped at the {budget.max_attempts}-attempt limit."
    elif blocker == "chunk_limit":
        reason += f" Recovery stopped at the {budget.max_chunks}-chunk limit."
    elif blocker == "time_limit":
        reason += f" Recovery stopped at the {budget.max_seconds:g}-second time limit."
    elif not recovery_possible:
        reason += " Recovery was not attempted."
    return {
        "decision": "ABSTAIN",
        "reason": reason.strip(),
        "claim_outcomes": outcomes,
        "budget": budget.snapshot(),
    }


def final_decision(claims: list[dict], budget: RecoveryBudget, *, forced_reason: str | None = None) -> dict:
    """Close the loop: RECOVER is never returned as a final stored run decision."""
    result = decide(claims, budget, recovery_possible=False, forced_reason=forced_reason)
    if result["decision"] == "RECOVER":
        result["decision"] = "ABSTAIN"
        result["reason"] = result["reason"] + " Recovery budget ended before the claim could be resolved."
    return result


def _claim_snapshot(claim: dict) -> dict:
    return copy.deepcopy(claim)


def recover_claim(
    db,
    claim: dict,
    chunks: list[dict],
    question: str,
    budget: RecoveryBudget,
    *,
    attempt_number: int | None = None,
    search_fn: Callable | None = None,
    clock: Callable[[], float] | None = None,
) -> dict | None:
    """Run one bounded recovery attempt for exactly one claim.

    Returns ``None`` when a budget check forbids another attempt. The caller
    decides the attempt-level RETURN/RECOVER/ABSTAIN after inserting the
    re-verified claim into the complete claim set.
    """
    can, _blocker = budget.can_attempt()
    if not can:
        return None
    now = clock or budget.clock
    started = now()
    number = attempt_number if attempt_number is not None else budget.attempts + 1
    query, strategy = targeted_query(
        claim, question, attempt=max(1, number)
    )
    before = _claim_snapshot(claim)
    hits: list[dict] = []
    retrieval_note: str | None = None
    retrieval_error: str | None = None
    try:
        search_call = search_fn or (lambda database, q, k: search(database, q, k))
        candidate_result = search_call(db, query, max(3, settings.top_k))
        if isinstance(candidate_result, tuple):
            hits, retrieval_note = candidate_result[0], candidate_result[1]
        else:
            hits = candidate_result or []
    except Exception as exc:  # retrieval must never crash the run
        retrieval_error = f"{type(exc).__name__}: {exc}"

    added, annotated, duplicates = dedupe_additions(
        chunks, hits, budget.remaining_chunks()
    )
    combined = chunks + added
    if added:
        after = verify_all([claim], combined)["claims"][0]
        after["index"] = claim.get("index")
        after["id"] = claim.get("id")
        after["method"] = "rule_based_evidence_v1 (post_recovery)"
        after["explanation"] = "Re-verified against original and newly retrieved evidence. " + after.get("explanation", "")
    else:
        after = copy.deepcopy(claim)
    budget.attempts += 1
    budget.added_chunks += len(added)
    duration_ms = round(max(0.0, now() - started) * 1000, 2)
    timed_out = budget.elapsed_seconds() >= budget.max_seconds or duration_ms >= budget.max_seconds * 1000

    if retrieval_error:
        failure_reason = f"retrieval_error: {retrieval_error}"
    elif timed_out:
        failure_reason = "timeout"
    elif not added:
        failure_reason = "duplicate_evidence_only" if duplicates and hits else "no_new_unique_evidence"
    elif after.get("status") == "CONTRADICTED":
        failure_reason = "contradiction_unresolved"
    elif after.get("status") != "SUPPORTED":
        failure_reason = "insufficient_after_recovery"
    elif claim_is_return_eligible(after, budget.min_evidence) is False:
        failure_reason = "below_minimum_evidence"
    else:
        failure_reason = None

    recovered = claim_is_return_eligible(after, budget.min_evidence) and not claim_is_return_eligible(
        before, budget.min_evidence
    )
    return {
        "attempt_number": number,
        "claim_id": claim.get("id"),
        "claim_text": claim.get("text"),
        "trigger_status": claim.get("status"),
        "query": query,
        "query_strategy": strategy,
        "retrieval_mode": getattr(settings, "recovery_retrieval_mode", "hybrid_rerank"),
        "retrieval_note": retrieval_note,
        "retrieved": annotated,
        "added_chunk_ids": [row.get("chunk_id") for row in added],
        "duplicates_excluded": duplicates,
        "before": before,
        "after": after,
        "before_status": before.get("status"),
        "after_status": after.get("status"),
        "before_strength": round(float(before.get("evidence_strength") or 0.0), 3),
        "after_strength": round(float(after.get("evidence_strength") or 0.0), 3),
        "recovered": recovered,
        "duration_ms": duration_ms,
        "failure_reason": failure_reason,
        "budget": budget.snapshot(),
        "combined_chunks": combined,
    }
