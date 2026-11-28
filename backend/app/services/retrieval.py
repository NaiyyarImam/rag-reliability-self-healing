import re, math
from collections import Counter

STOP = {"what","when","where","which","who","does","with","from","that","this","there","their","about","have","will","would","could","should","for","the","and","are","was","were","is","in","of","to","a","an","on","it","by","be"}
def terms(text: str) -> list[str]: return [x for x in re.findall(r"[a-z0-9]+", text.lower()) if x not in STOP]
def embed(text: str) -> dict[str, int]: return dict(Counter(terms(text)))
def similarity(a: str, b: str) -> float:
    va, vb = embed(a), embed(b)
    if not va or not vb: return 0.0
    dot = sum(v * vb.get(k, 0) for k, v in va.items())
    norm = math.sqrt(sum(v*v for v in va.values()) * sum(v*v for v in vb.values()))
    return dot / norm if norm else 0.0
def retrieve(db, query: str, top_k: int, threshold: float = 0.0):
    from ..models import Chunk
    rows = db.query(Chunk).all()
    requested_ranges={tuple(m.groups()) for m in re.finditer(r"\b(20\d\d)\s*[-–—/]\s*(20\d\d)\b",query)}
    exact_period_present=any(requested_ranges & {tuple(m.groups()) for m in re.finditer(r"\b(20\d\d)\s*[-–—/]\s*(20\d\d)\b",row.text)} for row in rows)
    hits = []
    for chunk in rows:
        source_ranges={tuple(m.groups()) for m in re.finditer(r"\b(20\d\d)\s*[-–—/]\s*(20\d\d)\b",chunk.text)}
        if exact_period_present and requested_ranges and source_ranges and not (requested_ranges & source_ranges):
            continue
        score = similarity(query, chunk.text)
        if score >= threshold:
            hits.append({"chunk_id": chunk.id, "document_id": chunk.document_id, "document_name": chunk.document.name, "page": chunk.page, "text": chunk.text, "score": round(score, 4)})
    return sorted(hits, key=lambda x: x["score"], reverse=True)[:top_k]
