import uuid
from .retrieval import retrieve, terms
from .validation import validate_context, extract_claims, verify_claims
from .generation import generate
from ..config import settings

def ask(db, question: str, demo_mode: bool = True, top_k: int | None = None):
    logs=[{"attempt":0,"stage":"retrieval","message":"Initial retrieval started."}]
    k=top_k or settings.top_k; chunks=retrieve(db,question,k,settings.similarity_threshold)
    context=validate_context(question,chunks)
    logs.append({"attempt":0,"stage":"context_validation","message":f"Retrieved {len(chunks)} chunks; lexical coverage {context['query_term_coverage']}."})
    attempts=0
    while (not context["sufficient"] or not chunks or context["contradiction_candidates"]) and attempts < settings.max_recovery_attempts:
        attempts+=1
        reformulated=question + " policy requirement effective session year attendance"
        logs.append({"attempt":attempts,"stage":"reformulation","message":"Expanded query with policy, requirement, effective session, year, and attendance terms."})
        more=retrieve(db,reformulated,k+attempts,settings.similarity_threshold)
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
        claims=extract_claims(answer); verification=verify_claims(claims,chunks)
        if provider=="ollama":
            while any(item["label"] in ("Unsupported", "Partially Supported", "Contradicted") for item in verification) and attempts < settings.max_recovery_attempts:
                attempts+=1
                failed=" ".join(item["claim"] for item in verification if item["label"]!="Supported")
                reformulated=question+" "+" ".join(terms(failed))
                logs.append({"attempt":attempts,"stage":"reformulation","message":"Reformulated the question around claims that lacked full evidence support."})
                more=retrieve(db,reformulated,k+attempts,settings.similarity_threshold)
                ids={c["chunk_id"] for c in chunks}; added=[c for c in more if c["chunk_id"] not in ids]
                chunks=(chunks+added)[:k+attempts]
                context=validate_context(question,chunks)
                logs.append({"attempt":attempts,"stage":"additional_retrieval","message":f"Added {len(added)} unique chunks during claim recovery."})
                if context["contradiction_candidates"]:
                    logs.append({"attempt":attempts,"stage":"conflict_detected","message":"Recovery retrieval found conflicting numeric evidence; generation stopped."})
                    break
                answer,provider=generate(question,chunks,demo_mode=False)
                logs.append({"attempt":attempts,"stage":"regeneration","message":"Answer regenerated with the expanded evidence set."})
                claims=extract_claims(answer); verification=verify_claims(claims,chunks)
                logs.append({"attempt":attempts,"stage":"revalidation","message":f"Rechecked {len(verification)} claims against the retrieved chunks."})
            if context["contradiction_candidates"]:
                detail="; ".join(f"{item['sources'][0]} and {item['sources'][1]} report different values for {', '.join(item['period'])}" for item in context["contradiction_candidates"])
                answer=f"Conflicting evidence: {detail}. I cannot establish which value applies, so I am withholding a verified answer."
                claims=[]; verification=[]; provider="none"; validated=False; status="LOW"
            elif any(item["label"] in ("Unsupported", "Partially Supported", "Contradicted") for item in verification):
                answer="Insufficient evidence: answer claims remained unsupported after the configured recovery attempts, so the generated answer was withheld."
                claims=[]; verification=[]; provider="none"; validated=False; status="INSUFFICIENT EVIDENCE"
                logs.append({"attempt":attempts,"stage":"abstention","message":"Answer verification still failed after bounded regeneration; unsupported answer withheld."})
            else:
                supported=sum(x['label']=="Supported" for x in verification); unsupported=sum(x['label']=="Unsupported" for x in verification)
                validated=bool(verification) and all(x["label"]=="Supported" for x in verification)
                status="HIGH" if validated else "MODERATE" if supported or any(x["label"]=="Partially Supported" for x in verification) else "LOW"
                logs.append({"attempt":attempts,"stage":"verification","message":f"Verified {supported} supported and {unsupported} unsupported claims; labels are heuristic."})
        else:
            supported=sum(x['label']=="Supported" for x in verification); unsupported=sum(x['label']=="Unsupported" for x in verification)
            validated=bool(verification) and all(x["label"]=="Supported" for x in verification)
            status="HIGH" if validated else "MODERATE" if supported or any(x["label"]=="Partially Supported" for x in verification) else "LOW"
            logs.append({"attempt":attempts,"stage":"verification","message":f"Verified {supported} supported and {unsupported} unsupported claims; labels are heuristic."})
    return {"id":str(uuid.uuid4()),"question":question,"answer":answer,"provider":provider,"chunks":chunks,"context_validation":context,"claims":verification,"reliability":{"status":status,"evidence_coverage":round(sum(x['label'] in ('Supported','Partially Supported') for x in verification)/max(1,len(verification)),3) if verification else 0,"supported_claim_count":sum(x['label']=='Supported' for x in verification),"unsupported_claim_count":sum(x['label']=='Unsupported' for x in verification),"contradicted_claim_count":len(context['contradiction_candidates'])+sum(x['label']=='Contradicted' for x in verification),"verification_status":"conflict_detected" if context['contradiction_candidates'] else "heuristic" if verification else "not_applicable"},"recovery_attempts":attempts,"recovery_log":logs,"validated":validated}
