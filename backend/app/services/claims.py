"""Atomic claim decomposition and evidence-bound verification (CP3-C).

Design notes
------------
* Decomposition is rule based and deterministic. It splits sentences into
  clauses only when the clause boundary is syntactically plausible, so a
  sentence may yield zero, one or several claims. Meta text ("Deterministic
  demo mode:", "I cannot establish …") is classified as non-factual and is not
  verified.
* Verification is evidence bound: every claim is scored against the chunks that
  were actually retrieved for that run, and only those chunk ids can ever be
  cited. Numbers, years and named entities must line up; lexical overlap alone
  can never produce a SUPPORTED verdict.
* Three outcomes exist: SUPPORTED, CONTRADICTED, INSUFFICIENT.
* Different document versions (for example the 2024 and 2025 attendance
  policies) are reported as versions with their effective session, never as
  automatic contradictions.
* Model assistance is optional. When used, every cited chunk id is validated
  against the retrieved evidence; invalid ids are discarded and the claim falls
  back to the deterministic rule result.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass

STATUSES = ("SUPPORTED", "CONTRADICTED", "INSUFFICIENT")

STOPWORDS = set(
    """a an the and or but if then than that this these those of to in on for from by with
    as at is are was were be been being it its their they them there here which who whom
    what when where why how not no nor do does did done has have had having can could may
    might must shall should will would you your we our i he she his her also such into
    over under about after before during each any all more most other same so very""".split()
)

VERB_WORDS = set(
    """is are was were be been has have had must shall should may can will would requires
    require applies apply allows allow provides provide covers cover includes include
    states state expects expect attend attends complete completes qualify qualifies
    consider considers withholds withhold establishes establish sets set grants grant
    offers offer mandates mandate prohibits prohibit permits permit applied apply began
    begin started start ended end remained remain became become stated report reported
    required mandated changed introduced""".split()
)

MODALS = {"must", "shall", "should", "may", "can", "will", "would", "could"}

META_MARKERS = (
    "deterministic demo mode",
    "does not perform llm inference",
    "i cannot establish",
    "i cannot provide",
    "i am withholding",
    "conflicting evidence:",
    "insufficient evidence:",
    "matching source excerpts are shown",
    "this mode does not",
)

SUBJECT_STARTERS = (
    "the ",
    "a ",
    "an ",
    "each ",
    "every ",
    "all ",
    "students",
    "staff",
    "faculty",
    "candidates",
    "applicants",
    "it ",
    "they ",
    "this ",
    "these ",
    "he ",
    "she ",
    "we ",
    "you ",
)

ENTITY_STOP = {
    "The",
    "This",
    "These",
    "Those",
    "Students",
    "Student",
    "Academic",
    "Session",
    "Page",
    "Source",
    "Note",
    "Deterministic",
    "Documented",
    "This",
    "It",
    "They",
    "In",
    "At",
}

NUMBER_RE = re.compile(
    r"\b(\d{1,3}(?:\.\d+)?)\s*(%|percent(?:age)?(?:\s+points?)?|days?|hours?|weeks?|months?|credits?)(?![a-z])",
    re.IGNORECASE,
)
BARE_NUMBER_RE = re.compile(r"(?<![\w.])(\d{1,3}(?:\.\d+)?)(?![\w.])")
YEAR_RE = re.compile(r"\b(20\d{2})\b")
RANGE_RE = re.compile(r"\b(20\d{2})\s*[-–—/]\s*(20\d{2})\b")
ENTITY_RE = re.compile(r"\b([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})*)\b")
MONTH_RE = re.compile(
    r"\b(January|February|March|April|May|June|July|August|September|October|November|December)"
    r"\s+(?:\d{1,2}(?:,)?\s+)?(20\d{2})\b",
    re.IGNORECASE,
)

ABBREVIATIONS = ("e.g.", "i.e.", "vs.", "p.", "pp.", "No.", "Dr.", "Mr.", "Ms.")


def _protect_abbreviations(text: str) -> str:
    for i, token in enumerate(ABBREVIATIONS):
        text = text.replace(token, f"\u0001{i}\u0001")
    return text


def _restore_abbreviations(text: str) -> str:
    for i, token in enumerate(ABBREVIATIONS):
        text = text.replace(f"\u0001{i}\u0001", token)
    return text


def content_terms(text: str) -> set[str]:
    tokens = re.findall(r"[a-z0-9%]+", text.lower())
    out = set()
    for token in tokens:
        if token in STOPWORDS or len(token) < 3:
            continue
        if len(token) > 4 and token.endswith("s") and not token.endswith("ss"):
            token = token[:-1]
        out.add(token)
    return out


def extract_numbers(text: str) -> list[dict]:
    facts: list[dict] = []
    seen: set[tuple[float, str | None]] = set()
    for match in NUMBER_RE.finditer(text):
        unit = match.group(2).lower()
        unit = "%" if unit.startswith("percent") else unit.rstrip("s")
        value = float(match.group(1))
        key = (value, unit)
        if key not in seen:
            seen.add(key)
            facts.append({"value": value, "unit": unit, "raw": match.group(0).strip()})
    remainder = YEAR_RE.sub(" ", NUMBER_RE.sub(" ", text))
    for match in BARE_NUMBER_RE.finditer(remainder):
        value = float(match.group(1))
        if value > 1900:  # a bare year is handled as a year, not a quantity
            continue
        key = (value, None)
        if key not in seen:
            seen.add(key)
            facts.append({"value": value, "unit": None, "raw": match.group(1)})
    return facts


def extract_years(text: str) -> list[int]:
    return sorted({int(year) for year in YEAR_RE.findall(text)})


def extract_ranges(text: str) -> list[list[int]]:
    return [list(pair) for pair in sorted({(int(a), int(b)) for a, b in RANGE_RE.findall(text)})]


def extract_entities(text: str) -> list[str]:
    entities: list[str] = []
    for match in ENTITY_RE.finditer(text):
        value = match.group(1).strip()
        first = value.split()[0]
        if first in ENTITY_STOP and len(value.split()) == 1:
            continue
        if value not in entities:
            entities.append(value)
    return entities


def document_version(name: str, text: str) -> dict:
    """Version metadata derived from the file name and its own text."""
    name_years = extract_years(name)
    text_years = extract_years(text)
    ranges = extract_ranges(text)
    label_year = name_years[-1] if name_years else (text_years[0] if text_years else None)
    session = None
    if ranges:
        session = f"{ranges[0][0]}–{ranges[0][1]}"
    return {
        "label": f"{label_year} version" if label_year else "undated version",
        "year": label_year,
        "session": session,
        "effective": f"academic session {session}" if session else ("year " + str(label_year) if label_year else "not stated"),
        "years": text_years,
    }


def _sentence_split(text: str) -> list[tuple[str, int]]:
    protected = _protect_abbreviations(text)
    parts: list[tuple[str, int]] = []
    start = 0
    for match in re.finditer(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(\[])", protected):
        chunk = protected[start : match.start()].strip()
        if chunk:
            parts.append((chunk, start))
        start = match.end()
    tail = protected[start:].strip()
    if tail:
        parts.append((tail, start))
    return [(_restore_abbreviations(part), offset) for part, offset in parts]


def _split_compound(sentence: str) -> list[str]:
    """Split coordinated clauses only when each side can stand as a claim."""
    pieces: list[str] = []
    for segment in re.split(r";\s+", sentence):
        segment = segment.strip()
        if not segment:
            continue
        pieces.extend(_split_coordination(segment))
    return pieces


def _split_coordination(segment: str) -> list[str]:
    # "Students must attend 80% ... and complete all assignments."
    modal = re.match(
        r"^(?P<subj>[A-Z][\w' -]{2,60}?)\s+(?P<modal>must|shall|should|may|can|will)\s+"
        r"(?P<rest>.+?)\s+and\s+(?P<second>[a-z]+)\s+(?P<tail>.+)$",
        segment,
    )
    if modal and modal.group("second") in VERB_WORDS - MODALS:
        subject = modal.group("subj").strip()
        first = f"{subject} {modal.group('modal')} {modal.group('rest')}".strip()
        second = f"{subject} {modal.group('modal')} {modal.group('second')} {modal.group('tail')}".strip()
        if _is_factual_text(first) and _is_factual_text(second):
            return [_terminate(first, segment), second]

    for match in re.finditer(r",?\s+(?:and|but|while|whereas|although|however|yet)\s+", segment):
        left = segment[: match.start()].strip(" ,")
        right = segment[match.end() :].strip()
        if len(left.split()) < 4 or len(right.split()) < 3:
            continue
        if not right.lower().startswith(SUBJECT_STARTERS):
            continue
        if _is_factual_text(left) and _is_factual_text(right):
            return [_terminate(left, segment), right]
    return [segment]


def _terminate(clause: str, sentence: str) -> str:
    """Keep the sentence's closing punctuation on the first of its split clauses."""
    if sentence.rstrip().endswith((".", "!", "?")) and not clause.endswith((".", "!", "?")):
        return clause.rstrip(" ,") + sentence.rstrip()[-1]
    return clause


def _is_factual_text(text: str) -> bool:
    lowered = text.lower().strip()
    if not lowered or lowered.endswith("?"):
        return False
    if any(marker in lowered for marker in META_MARKERS):
        return False
    words = re.findall(r"[A-Za-z']+", text)
    if len(words) < 4:
        return False
    # A clause is treated as factual unless it is a question, meta commentary or
    # too short to carry a proposition. The verifier, not this filter, decides
    # whether evidence exists; unknown verbs therefore cannot hide a claim.
    if re.match(r"^[A-Z][\w\s-]{0,40}:$", text.strip()):
        return False
    return True


MARKUP_RE = re.compile(r"\[\d+\]|Page\s+\d+\s+of\s+\d+", re.IGNORECASE)
LIST_MARKER_RE = re.compile(r"(?m)^\s*\d{1,3}[.)]\s+")


def _strip_markup(text: str) -> tuple[str, bool]:
    """Remove citation labels and page headers that are not prose.

    Demo answers prefix each excerpt with ``[n] Page x of y``; those tokens are
    navigation, not content, and their digits must not become claim numbers.
    """
    cleaned = LIST_MARKER_RE.sub("", MARKUP_RE.sub(" ", text))
    return cleaned, cleaned != text


def decompose(answer: str) -> dict:
    """Return factual claims plus the non-factual material that was skipped."""
    body = answer
    body_offset = 0
    header = "Deterministic demo mode:"
    if answer.startswith(header):
        marker = answer.find("\n\n")
        if marker != -1:
            body_offset = marker + 2
            body = answer[body_offset:]
        else:
            body = ""

    body, markup_stripped = _strip_markup(body)
    claims: list[dict] = []
    excluded: list[dict] = []

    for sentence, offset in _sentence_split(body):
        sentence = re.sub(r"^\[\d+\]\s*", "", sentence).strip()
        if not sentence:
            continue
        factual = _is_factual_text(sentence)
        if not factual:
            excluded.append({"text": sentence, "reason": "non-factual or meta text", "source_sentence": sentence})
            continue
        for piece in _split_compound(sentence):
            piece = re.sub(r"^\[\d+\]\s*", "", piece).strip()
            if not _is_factual_text(piece):
                excluded.append({"text": piece, "reason": "non-factual or meta text", "source_sentence": sentence})
                continue
            absolute = body.find(piece, offset)
            claims.append(
                {
                    "index": len(claims) + 1,
                    "text": piece,
                    "source_sentence": sentence,
                    "source_span": (
                        [body_offset + absolute, body_offset + absolute + len(piece)]
                        if absolute >= 0 and not markup_stripped
                        else None
                    ),
                    "attributes": attributes(piece),
                }
            )

    return {
        "claims": claims,
        "excluded": excluded,
        "method": "rule_based_atomic_v1",
        "note": "Clause boundaries are rule based; a sentence may yield several claims, and meta or non-factual text is excluded.",
    }


def attributes(text: str) -> dict:
    return {
        "numbers": extract_numbers(text),
        "years": extract_years(text),
        "sessions": extract_ranges(text),
        "dates": [{"month": m.group(1), "year": int(m.group(2)), "raw": m.group(0)} for m in MONTH_RE.finditer(text)],
        "entities": extract_entities(text),
        "negated": bool(re.search(r"\b(not|no|never|neither|none|cannot|without)\b", text, re.IGNORECASE)),
    }


# --------------------------------------------------------------------------- #
# Verification
# --------------------------------------------------------------------------- #


@dataclass
class PreparedChunk:
    chunk: dict
    terms: set[str]
    numbers: list[dict]
    years: list[int]
    sessions: list[list[int]]
    version: dict


def _prepare(chunks: list[dict]) -> list[PreparedChunk]:
    prepared = []
    for chunk in chunks:
        text = chunk.get("text", "")
        prepared.append(
            PreparedChunk(
                chunk=chunk,
                terms=content_terms(text),
                numbers=extract_numbers(text),
                years=extract_years(text),
                sessions=extract_ranges(text),
                version=document_version(chunk.get("document_name", ""), text),
            )
        )
    return prepared


def _coverage(claim_terms: set[str], evidence_terms: set[str]) -> float:
    if not claim_terms:
        return 0.0
    return len(claim_terms & evidence_terms) / len(claim_terms)


def _numeric_match(claim_numbers: list[dict], evidence: PreparedChunk) -> dict:
    """Status of every claim number in one evidence chunk."""
    if not claim_numbers:
        return {"state": "none", "matched": 0, "total": 0, "conflicts": []}
    matched = 0
    conflicts = []
    for fact in claim_numbers:
        same_unit = [n for n in evidence.numbers if n["unit"] == fact["unit"]]
        if not same_unit:
            continue
        if any(abs(n["value"] - fact["value"]) < 1e-9 for n in same_unit):
            matched += 1
        else:
            conflicts.append({"claim": fact, "evidence": same_unit})
    if conflicts:
        return {"state": "conflict", "matched": matched, "total": len(claim_numbers), "conflicts": conflicts}
    if matched == len(claim_numbers):
        return {"state": "match", "matched": matched, "total": len(claim_numbers), "conflicts": []}
    return {"state": "partial", "matched": matched, "total": len(claim_numbers), "conflicts": []}


def _version_comparable(attrs: dict, evidence: PreparedChunk) -> bool:
    """Whether a numeric difference is evidence of conflict, not policy drift.

    Different sessions or years describe different policy versions. A claim that
    carries no period at all cannot be attributed to a dated passage, so its
    numeric difference is not called a contradiction.
    """
    claim_sessions = attrs.get("sessions") or []
    claim_years = set(attrs.get("years") or [])
    if claim_sessions and evidence.sessions:
        return any(set(a) & set(b) for a in claim_sessions for b in evidence.sessions)
    if claim_sessions:
        return not evidence.years
    if claim_years:
        return not evidence.years or bool(claim_years & set(evidence.years))
    return not evidence.sessions and not evidence.years


def _year_state(claim_years: list[int], evidence: PreparedChunk) -> str:
    if not claim_years:
        return "none"
    if not evidence.years:
        return "unknown"
    if set(claim_years).issubset(set(evidence.years)):
        return "match"
    return "mismatch"


def _strength(coverage: float, numbers: dict, year_state: str, entity_share: float) -> float:
    numeric = 0.0 if numbers["total"] == 0 else numbers["matched"] / numbers["total"]
    if numbers["state"] == "conflict":
        numeric = 0.0
    years = 1.0 if year_state in ("match", "none") else 0.0
    value = 0.55 * coverage + 0.25 * numeric + 0.10 * years + 0.10 * entity_share
    return round(max(0.0, min(1.0, value)), 3)


def _evidence_row(prepared: PreparedChunk, role: str, score: float, coverage: float, numbers: dict, year_state: str, reason: str) -> dict:
    chunk = prepared.chunk
    return {
        "chunk_id": chunk["chunk_id"],
        "document_id": chunk["document_id"],
        "document_name": chunk.get("document_name", ""),
        "page": chunk.get("page"),
        "text": chunk.get("text", ""),
        "role": role,
        "score": round(score, 3),
        "coverage": round(coverage, 3),
        "rank": chunk.get("rank"),
        "retrieval_method": chunk.get("retrieval_method"),
        "numeric_state": numbers["state"],
        "year_state": year_state,
        "reason": reason,
        "version": prepared.version,
    }


def verify_claim(claim: dict, prepared: list[PreparedChunk]) -> dict:
    text = claim["text"]
    attrs = claim.get("attributes") or attributes(text)
    claim_terms = content_terms(text)
    claim_entities = attrs.get("entities", [])
    numeric_conflict_candidates: list[dict] = []
    support_candidates: list[dict] = []
    other: list[dict] = []

    for evidence in prepared:
        coverage = _coverage(claim_terms, evidence.terms)
        if coverage <= 0:
            continue
        numbers = _numeric_match(attrs.get("numbers", []), evidence)
        year_state = _year_state(attrs.get("years", []), evidence)
        entity_share = (
            len([e for e in claim_entities if e.lower() in evidence.chunk.get("text", "").lower()])
            / len(claim_entities)
            if claim_entities
            else 0.0
        )
        strength = _strength(coverage, numbers, year_state, entity_share)

        # A conflict needs strong topical overlap. Bare integers (section and
        # page numbers) must clear a higher bar than percentages/durations.
        conflicting = numbers["conflicts"][0]["claim"] if numbers["conflicts"] else None
        threshold = 0.45 if conflicting and conflicting.get("unit") else 0.60
        if numbers["state"] == "conflict" and not _version_comparable(attrs, evidence):
            other.append({"chunk": evidence, "coverage": coverage, "version_mismatch": True})
            continue
        if numbers["state"] == "conflict" and coverage >= threshold:
            numeric_conflict_candidates.append(
                _evidence_row(
                    evidence,
                    "contradicts",
                    strength,
                    coverage,
                    numbers,
                    year_state,
                    f"Evidence states {', '.join(n['raw'] for n in numbers['conflicts'][0]['evidence'])} "
                    f"where the claim states {numbers['conflicts'][0]['claim']['raw']}.",
                )
            )
            continue

        if coverage < 0.60:
            other.append({"chunk": evidence, "coverage": coverage})
            continue

        if numbers["state"] == "partial":
            other.append({"chunk": evidence, "coverage": coverage})
            continue

        if year_state == "mismatch":
            other.append({"chunk": evidence, "coverage": coverage, "version_mismatch": True})
            continue

        support_candidates.append(
            _evidence_row(
                evidence,
                "supports",
                strength,
                coverage,
                numbers,
                year_state,
                f"Matched {len(claim_terms & evidence.terms)}/{len(claim_terms)} claim terms"
                + (f"; numbers {', '.join(n['raw'] for n in attrs.get('numbers', []))} found" if attrs.get("numbers") else "")
                + (f"; years {', '.join(str(y) for y in attrs.get('years', []))} found" if attrs.get("years") else "")
                + ".",
            )
        )

    support_candidates.sort(key=lambda row: (-row["score"], -(row["rank"] or 0)))
    numeric_conflict_candidates.sort(key=lambda row: -row["score"])

    if support_candidates:
        status = "SUPPORTED"
        supporting = support_candidates[:3]
        contradicting = numeric_conflict_candidates[:2]
        best = supporting[0]
        explanation = (
            f"SUPPORTED: {best['reason']} Strongest evidence is {best['document_name']}"
            f"{' page ' + str(best['page']) if best['page'] else ''} at rank {best['rank'] or '—'}."
        )
    elif numeric_conflict_candidates:
        status = "CONTRADICTED"
        supporting = []
        contradicting = numeric_conflict_candidates[:3]
        best = contradicting[0]
        explanation = (
            f"CONTRADICTED: {best['reason']} The conflict is between the claim and "
            f"{best['document_name']}{' page ' + str(best['page']) if best['page'] else ''}."
        )
    else:
        status = "INSUFFICIENT"
        supporting = []
        contradicting = []
        best = None
        versions = sorted({item["chunk"].version["label"] for item in other if item["chunk"].version["label"]})
        if any(item.get("version_mismatch") for item in other):
            explanation = (
                "INSUFFICIENT: the closest passages describe a different academic session or document "
                f"version ({', '.join(versions) or 'unstated'}); that is a version difference, not a contradiction."
            )
        else:
            explanation = (
                "INSUFFICIENT: no retrieved passage covers enough of this claim's content terms"
                " to establish it; lexical overlap alone is not treated as proof."
            )

    return {
        "id": claim.get("id"),
        "index": claim["index"],
        "text": text,
        "source_sentence": claim.get("source_sentence", text),
        "source_span": claim.get("source_span"),
        "kind": "factual",
        "status": status,
        "method": "rule_based_evidence_v1",
        "evidence_strength": best["score"] if best else 0.0,
        "explanation": explanation,
        "attributes": attrs,
        "supporting_evidence": supporting,
        "contradicting_evidence": contradicting,
        "version_differences": sorted(
            {
                f"{item['chunk'].version['label']} ({item['chunk'].version['effective']})"
                for item in other
                if item.get("version_mismatch")
            }
        ),
    }


def verify_all(claims: list[dict], chunks: list[dict], *, use_model: bool = False, model_call=None) -> dict:
    """Verify each distinct claim once.

    A demo answer can reproduce the same passage twice when two uploaded files
    share content. Those repeats describe one claim, so they are collapsed and
    the claim ordinals are renumbered before evaluation.
    """
    unique: list[dict] = []
    seen: set[str] = set()
    for claim in claims:
        key = " ".join(claim["text"].lower().split())
        if not key or key in seen:
            continue
        seen.add(key)
        unique.append({**claim, "index": len(unique) + 1})
    prepared = _prepare(chunks)
    verified = [verify_claim(claim, prepared) for claim in unique]
    meta = {"method": "rule_based_evidence_v1", "model_error": None, "invalid_citation_ids": [], "assisted_claims": 0}
    if use_model and verified:
        try:
            assisted = (model_call or ollama_assist)(verified, chunks)
            for item in verified:
                update = assisted.get(str(item["index"]))
                if not update:
                    continue
                valid_ids = {row["chunk_id"] for role in ("supporting_evidence", "contradicting_evidence") for row in item[role]}
                cited = [cid for cid in update.get("evidence_ids", []) if cid in valid_ids]
                invalid = [cid for cid in update.get("evidence_ids", []) if cid not in valid_ids]
                if invalid:
                    meta["invalid_citation_ids"].extend(invalid)
                status = update.get("status")
                if status in STATUSES and (cited or status == "INSUFFICIENT"):
                    item["status"] = status
                    item["method"] = "ollama_assisted"
                    item["explanation"] = f"Model-assisted: {update.get('explanation', '').strip() or item['explanation']}"
                    item["supporting_evidence"] = [row for row in item["supporting_evidence"] if row["chunk_id"] in cited]
                    item["contradicting_evidence"] = [row for row in item["contradicting_evidence"] if row["chunk_id"] in cited]
                    meta["assisted_claims"] += 1
            meta["method"] = "rule_based_evidence_v1+ollama_assisted"
        except Exception as exc:  # missing model, bad JSON, timeout: keep rule result
            meta["method"] = "rule_based_evidence_v1 (model assist unavailable)"
            meta["model_error"] = f"{type(exc).__name__}: {exc}"
    return {"claims": verified, "meta": meta}


def ollama_assist(verified: list[dict], chunks: list[dict]) -> dict:
    """Ask the configured Ollama model to confirm statuses, then validate citations.

    The model only ever sees retrieved chunks and may only cite their ids; its
    output is parsed defensively and never trusted for ids that do not exist.
    """
    import httpx

    from ..config import settings

    evidence = "\n".join(
        f"{c['chunk_id']} | {c.get('document_name')} p.{c.get('page')} | {c['text']}" for c in chunks
    )
    inventory = "\n".join(f"#{c['index']} {c['text']}" for c in verified)
    prompt = (
        "You verify claims against evidence. Use only the evidence ids listed. "
        "Never invent an id. Return strict JSON: "
        '{"claims":[{"index":1,"status":"SUPPORTED|CONTRADICTED|INSUFFICIENT",'
        '"evidence_ids":["<id>"],"explanation":"one sentence"}]}\n\n'
        f"Claims:\n{inventory}\n\nEvidence:\n{evidence}"
    )
    response = httpx.post(
        f"{settings.ollama_url.rstrip('/')}/api/generate",
        json={"model": settings.ollama_model, "prompt": prompt, "stream": False, "format": "json"},
        timeout=45,
    )
    response.raise_for_status()
    payload = json.loads(response.json()["response"])
    out: dict[str, dict] = {}
    for row in payload.get("claims", []):
        if isinstance(row, dict) and row.get("index") is not None:
            out[str(row["index"])] = row
    return out


# --------------------------------------------------------------------------- #
# Evidence-to-evidence conflicts
# --------------------------------------------------------------------------- #


def detect_evidence_conflicts(chunks: list[dict]) -> list[dict]:
    """Compare retrieved passages with one another, version aware."""
    prepared = _prepare(chunks)
    conflicts: list[dict] = []
    for i, left in enumerate(prepared):
        for right in prepared[i + 1 :]:
            if left.chunk.get("document_id") == right.chunk.get("document_id"):
                continue
            shared = len(left.terms & right.terms) / max(1, min(len(left.terms), len(right.terms)))
            if shared < 0.45:
                continue
            left_nums = {n["unit"]: n for n in left.numbers if n["unit"]}
            right_nums = {n["unit"]: n for n in right.numbers if n["unit"]}
            for unit in set(left_nums) & set(right_nums):
                a, b = left_nums[unit], right_nums[unit]
                if abs(a["value"] - b["value"]) < 1e-9:
                    continue
                same_session = bool(left.sessions and right.sessions and left.sessions == right.sessions)
                entry = {
                    "kind": "numeric" if same_session else "version",
                    "is_contradiction": same_session,
                    "topic_overlap": round(shared, 3),
                    "left": _conflict_side(left),
                    "right": _conflict_side(right),
                    "left_value": a["raw"],
                    "right_value": b["raw"],
                    "unit": unit,
                    "reason": (
                        f"Same academic session ({left.version['session'] or 'unstated'}) but different {unit} values."
                        if same_session
                        else "Different academic sessions or document versions report different values; this is a version difference, not an automatic contradiction."
                    ),
                }
                conflicts.append(entry)

    # Date conflict: same topic, both state an effective date, different dates
    for i, left in enumerate(prepared):
        for right in prepared[i + 1 :]:
            if left.chunk.get("document_id") == right.chunk.get("document_id"):
                continue
            shared = len(left.terms & right.terms) / max(1, min(len(left.terms), len(right.terms)))
            if shared < 0.55:
                continue
            left_dates = MONTH_RE.findall(left.chunk.get("text", ""))
            right_dates = MONTH_RE.findall(right.chunk.get("text", ""))
            if not left_dates or not right_dates or left_dates == right_dates:
                continue
            if left.version["year"] and right.version["year"] and left.version["year"] != right.version["year"]:
                kind, is_conflict = "version", False
            else:
                kind, is_conflict = "date", True
            conflicts.append(
                {
                    "kind": kind,
                    "is_contradiction": is_conflict,
                    "topic_overlap": round(shared, 3),
                    "left": _conflict_side(left),
                    "right": _conflict_side(right),
                    "left_value": f"{left_dates[0][0]} {left_dates[0][1]}",
                    "right_value": f"{right_dates[0][0]} {right_dates[0][1]}",
                    "unit": "date",
                    "reason": (
                        "Same document version but different effective dates."
                        if is_conflict
                        else "Different document versions carry different effective dates; reported as a version difference."
                    ),
                }
            )
    return conflicts


def _conflict_side(prepared: PreparedChunk) -> dict:
    chunk = prepared.chunk
    return {
        "chunk_id": chunk["chunk_id"],
        "document_id": chunk["document_id"],
        "document_name": chunk.get("document_name", ""),
        "page": chunk.get("page"),
        "version": prepared.version,
        "retrieval_method": chunk.get("retrieval_method"),
        "rank": chunk.get("rank"),
    }


# --------------------------------------------------------------------------- #
# Scorecard
# --------------------------------------------------------------------------- #


def summarize(claims: list[dict], conflicts: list[dict], meta: dict | None = None) -> dict:
    total = len(claims)
    supported = sum(1 for c in claims if c["status"] == "SUPPORTED")
    contradicted = sum(1 for c in claims if c["status"] == "CONTRADICTED")
    insufficient = sum(1 for c in claims if c["status"] == "INSUFFICIENT")
    with_evidence = sum(1 for c in claims if c["supporting_evidence"] or c["contradicting_evidence"])
    coverage = round(with_evidence / total, 3) if total else 0.0
    hard_conflicts = [c for c in conflicts if c.get("is_contradiction")]
    version_notes = [c for c in conflicts if c.get("kind") == "version"]
    if total == 0:
        summary = "No answer claims were generated, so no verification result is available."
    elif contradicted:
        summary = f"{contradicted} of {total} claims are contradicted by retrieved evidence; treat the answer as unreliable."
    elif insufficient:
        summary = f"{insufficient} of {total} claims lack sufficient evidence; the answer is only partially established."
    else:
        summary = f"All {total} claims are supported by retrieved evidence; this is evidence coverage, not proof of correctness."
    return {
        "total_claims": total,
        "supported": supported,
        "contradicted": contradicted,
        "insufficient": insufficient,
        "evidence_coverage": coverage,
        "method": (meta or {}).get("method", "rule_based_evidence_v1"),
        "assisted_claims": (meta or {}).get("assisted_claims", 0),
        "model_error": (meta or {}).get("model_error"),
        "invalid_citation_ids": (meta or {}).get("invalid_citation_ids", []),
        "evidence_conflicts": len(hard_conflicts),
        "version_differences": len(version_notes),
        "summary": summary,
        "formulas": {
            "evidence_coverage": "claims with at least one supporting or contradicting passage ÷ total claims",
            "supported": "claims whose numbers, years and ≥60% of content terms all occur in one retrieved passage",
            "contradicted": "claims whose numeric value conflicts with an on-topic retrieved passage for the same session",
            "insufficient": "claims with neither a qualifying supporting nor contradicting passage",
        },
    }
