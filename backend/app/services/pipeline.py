import uuid

from . import bm25, hybrid, rerank, semantic
from .retrieval import retrieve, terms
from .validation import validate_context
from .claims import decompose, verify_all, detect_evidence_conflicts, summarize
from .generation import generate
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


def ask(db, question: str, demo_mode: bool = True, top_k: int | None = None):
    decomposition = {"excluded": []}
    verification_meta = {"method": "rule_based_evidence_v1"}
    logs=[{"attempt":0,"stage":"retrieval","message":f"Initial retrieval started using the {settings.retrieval_mode} method."}]
    k=top_k or settings.top_k; chunks=fetch(db,question,k)
    context=validate_context(question,chunks)
    logs.append({"attempt":0,"stage":"context_validation","message":f"Retrieved {len(chunks)} chunks; lexical coverage {context['query_term_coverage']}."})
    attempts=0
    while (not context["sufficient"] or not chunks or context["contradiction_candidates"]) and attempts < settings.max_recovery_attempts:
        attempts+=1
        reformulated=question + " policy requirement effective session year attendance"
        logs.append({"attempt":attempts,"stage":"reformulation","message":"Expanded query with policy, requirement, effective session, year, and attendance terms."})
        more=fetch(db,reformulated,k+attempts)
        ids={c['chunk_id'] for c in chunks}; added=[c for c in more if c['chunk_id'] not in ids]
        chunks=(chunks+added)[:k+attempts]
        context=validate_context(question,chunks)
        logs.append({"attempt":attempts,"stage":"additional_retrieval","message":f"Added {len(added)} unique chunks; context sufficiency is {'met' if context['sufficient'] else 'not met'}."})
        if context["sufficient"] and not context["contradiction_candidates"]: break
    if context["contradiction_candidates"]:
        details="; ".join(f"{c['sources'][0]} reports {', '.join(c['values'][0])} while {c['sources'][1]} reports {', '.join(c['values'][1])} for {', '.join(c['period'])}" for c in context["contradiction_candidates"])
        answer=f"Conflicting evidence: retrieved documents disagree on a numeric requirement. {details}. I cannot establish which value applies, so I am withholding a verified answer."
        claims=[]; verification=[]; status="LOW"; validated=False; provider="none"
        logs.append({"attempt":attempts,"stage":"conflict_abstention","message":"Conflicting numeric evidence for the same year remained after bounded retrieval; no value was presented as established."})
    elif not context["sufficient"] or not chunks:
        if context["date_gap"]:
            requested=", ".join(context["missing_years"])
            source_names=", ".join(sorted({c["document_name"] for c in chunks}))
            answer=f"Insufficient evidence: the retrieved documents ({source_names}) do not establish the policy for {requested}. They refer to prior or different academic sessions, so I cannot provide a verified requirement."
        else:
            answer="Insufficient evidence: the available documents do not establish a verified answer to this question."
        claims=[]; verification=[]; status="INSUFFICIENT EVIDENCE"; validated=False; provider="none"
        logs.append({"attempt":attempts,"stage":"abstention","message":"Evidence remained insufficient after configured retrieval attempts; answer withheld."})
    else:
        answer,provider=generate(question,chunks,demo_mode)
        logs.append({"attempt":attempts,"stage":"generation","message":f"Answer generated using {provider}."})
        decomposition=decompose(answer)
        claims=decomposition["claims"]
        verification=verify_all(claims,chunks,use_model=provider=="ollama")
        verification_meta=verification["meta"]
        verification=verification["claims"]
        logs.append({"attempt":attempts,"stage":"claim_decomposition","message":f"Decomposed the answer into {len(claims)} atomic claims; {len(decomposition['excluded'])} non-factual segments excluded."})
        if provider=="ollama":
            while any(item["status"] != "SUPPORTED" for item in verification) and attempts < settings.max_recovery_attempts:
                attempts+=1
                failed=" ".join(item["text"] for item in verification if item["status"]!="SUPPORTED")
                reformulated=question+" "+" ".join(terms(failed))
                logs.append({"attempt":attempts,"stage":"reformulation","message":"Reformulated the question around claims that lacked full evidence support."})
                more=fetch(db,reformulated,k+attempts)
                ids={c["chunk_id"] for c in chunks}; added=[c for c in more if c["chunk_id"] not in ids]
                chunks=(chunks+added)[:k+attempts]
                context=validate_context(question,chunks)
                logs.append({"attempt":attempts,"stage":"additional_retrieval","message":f"Added {len(added)} unique chunks during claim recovery."})
                if context["contradiction_candidates"]:
                    logs.append({"attempt":attempts,"stage":"conflict_detected","message":"Recovery retrieval found conflicting numeric evidence; generation stopped."})
                    break
                answer,provider=generate(question,chunks,demo_mode=False)
                logs.append({"attempt":attempts,"stage":"regeneration","message":"Answer regenerated with the expanded evidence set."})
                decomposition=decompose(answer); claims=decomposition["claims"]
                verification=verify_all(claims,chunks,use_model=True)
                verification_meta=verification["meta"]; verification=verification["claims"]
                logs.append({"attempt":attempts,"stage":"revalidation","message":f"Rechecked {len(verification)} claims against the retrieved chunks."})
            if context["contradiction_candidates"]:
                detail="; ".join(f"{item['sources'][0]} and {item['sources'][1]} report different values for {', '.join(item['period'])}" for item in context["contradiction_candidates"])
                answer=f"Conflicting evidence: {detail}. I cannot establish which value applies, so I am withholding a verified answer."
                claims=[]; verification=[]; provider="none"; validated=False; status="LOW"
            elif any(item["status"] != "SUPPORTED" for item in verification):
                answer="Insufficient evidence: answer claims remained unsupported after the configured recovery attempts, so the generated answer was withheld."
                claims=[]; verification=[]; provider="none"; validated=False; status="INSUFFICIENT EVIDENCE"
                logs.append({"attempt":attempts,"stage":"abstention","message":"Answer verification still failed after bounded regeneration; unsupported answer withheld."})
            else:
                supported=sum(x['status']=='SUPPORTED' for x in verification); insufficient=sum(x['status']=='INSUFFICIENT' for x in verification)
                validated=bool(verification) and all(x["status"]=="SUPPORTED" for x in verification)
                status="HIGH" if validated else "MODERATE" if supported else "LOW"
                logs.append({"attempt":attempts,"stage":"verification","message":f"Verified {supported} supported and {insufficient} insufficient claims with evidence-bound rules."})
        else:
            supported=sum(x['status']=='SUPPORTED' for x in verification); insufficient=sum(x['status']=='INSUFFICIENT' for x in verification)
            validated=bool(verification) and all(x["status"]=="SUPPORTED" for x in verification)
            status="HIGH" if validated else "MODERATE" if supported else "LOW"
            logs.append({"attempt":attempts,"stage":"verification","message":f"Verified {supported} supported and {insufficient} insufficient claims with evidence-bound rules."})
    # Conflict detection runs on the final evidence set so documents from
    # different sessions are reported as versions, not contradictions.
    conflicts=detect_evidence_conflicts(chunks)
    for item in verification:
        if not item.get("id"):
            item["id"] = str(uuid.uuid4())
    summary=summarize(verification,conflicts,verification_meta if verification else None)
    covered=sum(1 for x in verification if x['supporting_evidence'] or x['contradicting_evidence'])
    return {"id":str(uuid.uuid4()),"question":question,"answer":answer,"provider":provider,"chunks":chunks,"context_validation":context,"claims":verification,
            "claim_summary":{**summary,"excluded_segments":len(decomposition.get('excluded',[]))},
            "evidence_conflicts":conflicts,
            "reliability":{"status":status,
                "evidence_coverage":round(covered/max(1,len(verification)),3) if verification else 0,
                "total_claim_count":len(verification),
                "supported_claim_count":sum(x['status']=='SUPPORTED' for x in verification),
                "insufficient_claim_count":sum(x['status']=='INSUFFICIENT' for x in verification),
                "contradicted_claim_count":len([c for c in conflicts if c['is_contradiction']])+sum(x['status']=='CONTRADICTED' for x in verification),
                "verification_status":("conflict_detected" if context['contradiction_candidates']
                    else verification_meta['method'] if verification else "not_applicable")},
            "recovery_attempts":attempts,"recovery_log":logs,"validated":validated,"retrieval_mode":settings.retrieval_mode}
