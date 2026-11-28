import re
from .retrieval import terms

def validate_context(question: str, chunks: list[dict]) -> dict:
    q = set(terms(question)); union = set(t for c in chunks for t in terms(c["text"]))
    overlap = len(q & union) / max(1, len(q))
    dated = [c for c in chunks if re.search(r"\b20\d\d\b", c["text"])]
    requested_years = set(re.findall(r"\b20\d\d\b", question))
    requested_ranges = {tuple(m.groups()) for m in re.finditer(r"\b(20\d\d)\s*[-–—/]\s*(20\d\d)\b", question)}
    # For a question about an academic session *in* a year, a year that only
    # appears as the end of a preceding session range does not establish that
    # year's session policy (e.g. 2025–2026 is not 2026–2027).
    source_years = set(); source_ranges=set()
    for c in chunks:
        text = c["text"]
        years = set(re.findall(r"\b20\d\d\b", text))
        ranges = {tuple(m.groups()) for m in re.finditer(r"\b(20\d\d)\s*[-–—/]\s*(20\d\d)\b", text)}
        source_ranges.update(ranges)
        end_years = {second for _,second in ranges}
        source_years.update(years - end_years)
    covered_range_years={year for pair in requested_ranges & source_ranges for year in pair}
    missing_years = sorted((requested_years-covered_range_years) - source_years)
    date_gap = bool(requested_years and missing_years)
    conflicts = find_contradictions(chunks)
    return {"relevant": bool(chunks) and overlap >= 0.12, "sufficient": bool(chunks) and overlap >= 0.22 and not date_gap, "query_term_coverage": round(overlap, 3), "duplicate_chunks": len(chunks) - len({c["text"] for c in chunks}), "dated_sources_present": bool(dated), "requested_years": sorted(requested_years), "missing_years": missing_years, "date_gap": date_gap, "contradiction_candidates": conflicts, "limitations": "Lexical overlap, year presence, and numeric conflict screening are heuristics, not proof of relevance or factual correctness."}

def find_contradictions(chunks: list[dict]) -> list[dict]:
    """Flag conflicting numeric statements only when source periods match."""
    conflicts=[]
    for i,left in enumerate(chunks):
        for right in chunks[i+1:]:
            if left.get("document_id")==right.get("document_id"): continue
            lt,rt=left.get("text", ""),right.get("text", "")
            ly=set(re.findall(r"\b20\d\d\b",lt)); ry=set(re.findall(r"\b20\d\d\b",rt))
            if not ly or ly!=ry: continue
            ln=set(re.findall(r"\b\d+(?:\.\d+)?\s*(?:%|percent|days?|hours?)?\b",lt.lower()))
            rn=set(re.findall(r"\b\d+(?:\.\d+)?\s*(?:%|percent|days?|hours?)?\b",rt.lower()))
            if not ln or not rn or ln==rn: continue
            lterms=set(terms(lt)); rterms=set(terms(rt))
            shared=len(lterms & rterms)/max(1,min(len(lterms),len(rterms)))
            if shared < 0.35: continue
            conflicts.append({"sources":[left.get("document_name"),right.get("document_name")],"period":sorted(ly),"values":[sorted(ln),sorted(rn)],"reason":"Different numeric requirements appear in documents covering the same year and sharing topic terms."})
    return conflicts

def extract_claims(answer: str) -> list[str]:
    if answer.startswith("Deterministic demo mode:"):
        answer = answer.partition("\n\n")[2]
    return [p.strip() for p in re.split(r"(?<=[.!?])\s+", answer) if p.strip()]

def verify_claims(claims: list[str], chunks: list[dict]) -> list[dict]:
    output=[]
    for claim in claims:
        ct=set(terms(claim)); scored=[]
        for c in chunks:
            ev=set(terms(c["text"])); coverage=len(ct & ev)/max(1,len(ct))
            if coverage: scored.append((coverage,c))
        scored.sort(key=lambda x:x[0],reverse=True)
        score, source = scored[0] if scored else (0,None)
        label = "Supported" if score >= .6 else "Partially Supported" if score >= .3 else "Unsupported"
        output.append({"claim":claim,"label":label,"support_ratio":round(score,3),"evidence":source})
    return output
