import uuid

from . import bm25, hybrid, rerank, semantic
from .retrieval import retrieve, terms
from .validation import validate_context
from .claims import decompose, verify_all, detect_evidence_conflicts, summarize
from .generation import OllamaUnavailable, generate
from . import recovery
from ..config import settings


def hybrid_weights() -> dict:
    return {
        "lexical": settings.hybrid_weight_lexical,
        "bm25": settings.hybrid_weight_bm25,
        "semantic": settings.hybrid_weight_semantic,
    }


def fetch(db, question: str, k: int):
    """Retrieve with the configured method.

    ``lexical`` remains the default so behaviour is unchanged until the user
    selects another method. Semantic modes build any missing vectors on demand
    (resumable, batched) instead of silently falling back to lexical results.
    """
    mode = settings.retrieval_mode
    if mode == "bm25":
        return bm25.search(db, question, k)
    if mode == "semantic":
        hits, _build = semantic.search(db, question, k, ensure=True)
        return hits
    if mode == "hybrid":
        hits = hybrid.search(db, question, k, weights=hybrid_weights())
        if settings.rerank_enabled:
            return rerank.rerank(question, hits, k)
        return hits
    if mode == "hybrid_rerank":
        candidates = hybrid.search(
            db, question, max(k, settings.rerank_candidates), weights=hybrid_weights()
        )
        return rerank.rerank(question, candidates, k)
    return retrieve(db, question, k, settings.similarity_threshold)


def _context_query(question: str, context: dict, chunks: list[dict]) -> str:
    """Reformulate a pre-generation query from what is actually missing.

    There are no claims yet at this stage, so this cannot be claim-specific.
    It still avoids a fixed suffix: missing years and distinctive terms from
    the current evidence drive the expansion.
    """
    missing = context.get("missing_years") or []
    if missing:
        return f"{question} academic session {' '.join(str(year) for year in missing)}"
    if chunks:
        known = set(terms(question))
        extra: list[str] = []
        for chunk in chunks[:3]:
            for term in terms(chunk.get("text", "")):
                if term not in known and term not in extra:
                    extra.append(term)
        if extra:
            return f"{question} {' '.join(extra[:6])}"
    return f"{question} policy requirement"


def _normalise_attempt(event: dict) -> dict:
    clean = {key: value for key, value in event.items() if key != "combined_chunks"}
    return clean


def _replace_claim(verification: list[dict], updated: dict) -> None:
    for index, claim in enumerate(verification):
        if claim.get("id") == updated.get("id"):
            verification[index] = updated
            return


def _assign_ids(claims: list[dict]) -> None:
    for claim in claims:
        if not claim.get("id"):
            claim["id"] = str(uuid.uuid4())


def _unresolved_claim(verification: list[dict], attempted: dict[str, int], min_evidence: float) -> dict | None:
    unresolved = [
        claim
        for claim in verification
        if not recovery.claim_is_return_eligible(claim, min_evidence)
    ]
    if not unresolved:
        return None

    priority = {"CONTRADICTED": 0, "INSUFFICIENT": 1}

    def key(claim: dict):
        return (
            attempted.get(str(claim.get("id")), 0),
            priority.get(claim.get("status"), 2),
            claim.get("index", 0),
        )

    return sorted(unresolved, key=key)[0]


def _hard_conflict_reason(conflicts: list[dict]) -> str:
    details = []
    for conflict in conflicts:
        if not conflict.get("is_contradiction"):
            continue
        left = conflict.get("left", {})
        right = conflict.get("right", {})
        details.append(
            f"{left.get('document_name', 'one source')}"
            f"{' page ' + str(left.get('page')) if left.get('page') else ''} and "
            f"{right.get('document_name', 'another source')}"
            f"{' page ' + str(right.get('page')) if right.get('page') else ''} disagree "
            f"({conflict.get('reason', 'conflicting values')})"
        )
    if not details:
        return ""
    return (
        "Conflicting evidence remains in the retrieved passages: "
        + "; ".join(details)
        + ". The engine does not choose one side."
    )


def _abstention_text(decision: dict) -> str:
    return (
        f"Abstain: {decision.get('reason', 'evidence did not meet the verification requirements')} "
        "The candidate answer was withheld; the claim-level evidence is retained below for inspection."
    )


def ask(db, question: str, demo_mode: bool = True, top_k: int | None = None):
    decomposition = {"excluded": []}
    verification_meta = {"method": "rule_based_evidence_v1"}
    budget = recovery.budget_from_settings()
    logs = [{"attempt": 0, "stage": "retrieval", "message": f"Initial retrieval started using the {settings.retrieval_mode} method."}]
    k = top_k or settings.top_k
    chunks = fetch(db, question, k)
    context = validate_context(question, chunks)
    logs.append({"attempt": 0, "stage": "context_validation", "message": f"Retrieved {len(chunks)} chunks; lexical coverage {context['query_term_coverage']}."})

    # Pre-generation recovery is retained for questions that cannot yet yield
    # a candidate answer. It is bounded by the same run budget as claim recovery.
    while (
        not context["sufficient"] or not chunks or context["contradiction_candidates"]
    ) and budget.can_attempt()[0]:
        can, blocker = budget.can_attempt()
        if not can:
            logs.append({"attempt": budget.attempts, "stage": "budget_stop", "message": f"Recovery stopped: {blocker}."})
            break
        reformulated = _context_query(question, context, chunks)
        logs.append({"attempt": budget.attempts + 1, "stage": "reformulation", "message": "Reformulated the question from the missing period and retrieved terms."})
        more = fetch(db, reformulated, k + budget.attempts + 1)
        added, _annotated, _duplicates = recovery.dedupe_additions(
            chunks, more, budget.remaining_chunks()
        )
        chunks = chunks + added
        budget.attempts += 1
        budget.added_chunks += len(added)
        context = validate_context(question, chunks)
        logs.append({"attempt": budget.attempts, "stage": "additional_retrieval", "message": f"Added {len(added)} unique chunks; context sufficiency is {'met' if context['sufficient'] else 'not met'}."})
        if context["sufficient"] and not context["contradiction_candidates"]:
            break

    verification: list[dict] = []
    provider = "none"
    validated = False
    recovery_events: list[dict] = []
    forced_reason = None

    if context["contradiction_candidates"]:
        details = "; ".join(
            f"{c['sources'][0]} reports {', '.join(c['values'][0])} while {c['sources'][1]} reports {', '.join(c['values'][1])} for {', '.join(c['period'])}"
            for c in context["contradiction_candidates"]
        )
        answer = f"Conflicting evidence: retrieved documents disagree on a numeric requirement. {details}. I cannot establish which value applies, so I am withholding a verified answer."
        forced_reason = (
            "Conflicting evidence was found before generation. "
            + details
            + " No side was selected."
        )
        status = "LOW"
        provider = "none"
        logs.append({"attempt": budget.attempts, "stage": "conflict_abstention", "message": "Conflicting numeric evidence for the same period remained after bounded retrieval; no value was presented as established."})
    elif not context["sufficient"] or not chunks:
        if context["date_gap"]:
            requested = ", ".join(context["missing_years"])
            source_names = ", ".join(sorted({c["document_name"] for c in chunks}))
            answer = f"Insufficient evidence: the retrieved documents ({source_names}) do not establish the policy for {requested}. They refer to prior or different academic sessions, so I cannot provide a verified requirement."
            forced_reason = f"The retrieved evidence covers a different academic session than the requested year(s): {requested}."
        else:
            answer = "Insufficient evidence: the available documents do not establish a verified answer to this question."
            forced_reason = "The available documents did not produce a verifiable answer after bounded retrieval."
        status = "INSUFFICIENT EVIDENCE"
        provider = "none"
        logs.append({"attempt": budget.attempts, "stage": "abstention", "message": "Evidence remained insufficient after configured retrieval attempts; answer withheld."})
    else:
        answer, provider = generate(question, chunks, demo_mode)
        logs.append({"attempt": budget.attempts, "stage": "generation", "message": f"Answer generated using {provider}."})
        decomposition = decompose(answer)
        claims = decomposition["claims"]
        checked = verify_all(claims, chunks, use_model=provider == "ollama")
        verification_meta = checked["meta"]
        verification = checked["claims"]
        _assign_ids(verification)
        attempted: dict[str, int] = {}
        logs.append({"attempt": budget.attempts, "stage": "claim_decomposition", "message": f"Decomposed the answer into {len(claims)} atomic claims; {len(decomposition['excluded'])} non-factual segments excluded."})

        # Claim-specific recovery: one targeted query, bounded by the shared
        # run budget, re-verifies exactly the claim that failed.
        while True:
            current = recovery.decide(verification, budget)
            if current["decision"] != "RECOVER":
                break
            claim = _unresolved_claim(verification, attempted, budget.min_evidence)
            if claim is None:
                break
            attempted[str(claim.get("id"))] = attempted.get(str(claim.get("id")), 0) + 1
            event = recovery.recover_claim(db, claim, chunks, question, budget)
            if event is None:
                logs.append({"attempt": budget.attempts, "stage": "budget_stop", "message": "Claim recovery stopped at the configured budget."})
                break
            chunks = event.pop("combined_chunks", chunks)
            _replace_claim(verification, event["after"])
            attempt_decision = recovery.decide(verification, budget)
            event["decision"] = attempt_decision["decision"]
            recovery_events.append(_normalise_attempt(event))
            logs.append({
                "attempt": budget.attempts,
                "stage": "claim_recovery",
                "message": f"Targeted query for claim {claim.get('index')} added {len(event['added_chunk_ids'])} unique chunks; status {event['before_status']} → {event['after_status']}.",
            })
            logs.append({
                "attempt": budget.attempts,
                "stage": "claim_reverification",
                "message": f"Re-verified claim {claim.get('index')} against the expanded evidence set.",
            })

            # A live model may produce a better candidate answer from the new
            # evidence. Demo mode never invents a replacement answer. The
            # original attempt claim is persisted as an audit snapshot by
            # persist_recovery(), so regeneration cannot detach the trail.
            if provider == "ollama":
                try:
                    answer, provider = generate(question, chunks, demo_mode=False)
                    logs.append({"attempt": budget.attempts, "stage": "regeneration", "message": "Answer regenerated with the expanded evidence set."})
                except OllamaUnavailable as exc:
                    logs.append({"attempt": budget.attempts, "stage": "regeneration_failed", "message": f"Regeneration unavailable: {exc}"})
                else:
                    regeneration = decompose(answer)
                    checked = verify_all(regeneration["claims"], chunks, use_model=False)
                    verification_meta = checked["meta"]
                    verification = checked["claims"]
                    _assign_ids(verification)
                    logs.append({"attempt": budget.attempts, "stage": "revalidation", "message": f"Rechecked {len(verification)} claims against the retrieved chunks."})
            if attempt_decision["decision"] != "RECOVER":
                break

    conflicts = detect_evidence_conflicts(chunks)
    final = recovery.final_decision(verification, budget, forced_reason=forced_reason)
    hard_reason = _hard_conflict_reason(conflicts)
    if final["decision"] == "RETURN" and hard_reason:
        final = recovery.decide(
            verification, budget, recovery_possible=False, forced_reason=hard_reason
        )

    if final["decision"] == "RETURN":
        validated = True
        status = "HIGH"
    else:
        validated = False
        contradicted = any(claim.get("status") == "CONTRADICTED" for claim in verification)
        status = "LOW" if contradicted or hard_reason else "INSUFFICIENT EVIDENCE"
        if verification:
            answer = _abstention_text(final)

    final["hard_conflicts"] = [
        conflict for conflict in conflicts if conflict.get("is_contradiction")
    ]
    logs.append({
        "attempt": budget.attempts,
        "stage": "final_decision",
        "message": f"Decision {final['decision']}: {final['reason']}",
    })

    summary = summarize(verification, conflicts, verification_meta if verification else None)
    covered = sum(1 for x in verification if x["supporting_evidence"] or x["contradicting_evidence"])
    return {
        "id": str(uuid.uuid4()),
        "question": question,
        "answer": answer,
        "provider": provider,
        "chunks": chunks,
        "context_validation": context,
        "claims": verification,
        "claim_summary": {**summary, "excluded_segments": len(decomposition.get("excluded", []))},
        "evidence_conflicts": conflicts,
        "reliability": {
            "status": status,
            "evidence_coverage": round(covered / max(1, len(verification)), 3) if verification else 0,
            "total_claim_count": len(verification),
            "supported_claim_count": sum(x["status"] == "SUPPORTED" for x in verification),
            "insufficient_claim_count": sum(x["status"] == "INSUFFICIENT" for x in verification),
            "contradicted_claim_count": len([c for c in conflicts if c["is_contradiction"]]) + sum(x["status"] == "CONTRADICTED" for x in verification),
            "verification_status": ("conflict_detected" if context["contradiction_candidates"] else verification_meta["method"] if verification else "not_applicable"),
        },
        "recovery_attempts": budget.attempts,
        "recovery_events": recovery_events,
        "final_decision": final,
        "recovery_log": logs,
        "validated": validated,
        "retrieval_mode": settings.retrieval_mode,
    }
