# CP3-C — Claim-Level Reliability Verification

Status: **implemented and verified locally.** CP3-D has not been started.

Scope: RAGFlow 2.0 CP3-C only — atomic claim decomposition, three-outcome
verification, contradiction detection, evidence graph, reliability scorecard,
additive persistence, claim workspace UI, automated tests, and click-by-click
verification at desktop and mobile widths.

---

## 1. What was built

### 1.1 Atomic claim decomposition

`backend/app/services/claims.py` → `decompose()` (`rule_based_atomic_v1`).

- Splits the answer into sentences, then into clause units at `;` and
  coordination boundaries (`and`, `but`, `while`, …) **only when both sides are
  factual**. A compound such as “Students must attend 80% and complete all
  assignments” produces two claims; a prose sentence with a subordinate clause
  stays whole.
- In modal compounds (“Students must attend … and submit …”), the shared
  subject and modal are inherited by the second claim so each clause is
  independently verifiable.
- Excludes meta text, questions, headings, and non-factual fragments. Citation
  markup (`[n] Page x of y`) is stripped and `source_span` becomes `null` when
  offsets can no longer be trusted.
- Extracts attributes used later by verification and the UI: numbers with
  units, years, academic sessions (`2024–2025`), named entities, modality and
  negation flags.
- Each claim keeps the original answer, the source sentence, `source_span`
  where available, and a stable `index`. The answer itself is never rewritten.
- Exact duplicate claims are collapsed before verification (two uploaded files
  with identical content otherwise duplicated every claim and inflated the
  scorecard). Ordinals are renumbered contiguously.

### 1.2 Three-outcome verification

`verify_all()` / `verify_claim()` (`rule_based_evidence_v1`).

A claim is:

- **SUPPORTED** when one retrieved passage covers ≥ 0.60 of the claim’s content
  terms **and** contains every claim number in the same unit **and** every
  claim year.
- **CONTRADICTED** when an on-topic passage (coverage ≥ 0.45 for
  percentages/durations, ≥ 0.60 for bare integers) states a different value for
  the same period/version. A numeric difference across different academic
  sessions or document versions is **not** treated as a contradiction; it is
  recorded as a version difference with the version label and effective date.
- **INSUFFICIENT** otherwise — missing or off-topic evidence, unknown-version
  evidence, or attribute conflicts that cannot be attributed to one policy
  version.

Every result stores: claim id, text, status, supporting/contradicting evidence
ids, source document and page (from the linked chunk), explanation, method, and
`evidence_strength`.

`evidence_strength = 0.55 × term coverage + 0.25 × numeric agreement + 0.10 ×
year agreement + 0.10 × entity share`. It is documented in the UI and code as a
heuristic strength indicator, **not** correctness probability or model
confidence. Keyword overlap alone never produces SUPPORTED; all numbers and
years must also agree.

### 1.3 Model assistance and citation validation

- One optional Ollama call (`format: json`) when the run used live generation.
- The model sees only retrieved chunk ids. Returned ids are filtered against the
  claim’s own validated evidence rows. Invented ids are recorded in
  `invalid_citation_ids`, never persisted as links.
- Any missing model/JSON/timeout failure keeps the deterministic result and
  records `model_error`; it never fails the run.
- Model-assisted rows are labelled `ollama_assisted` in the claim card,
  inspector, graph and method panel.

### 1.4 Contradiction detection

`detect_evidence_conflicts()` runs at passage level over the final retrieved
set. It reports numeric, date, policy and version comparisons with:
left/right values, units, topic overlap, both chunks’ documents, versions,
effective dates, methods and ranks. Different versions are `is_contradiction:
false` (`kind: version`) and explicitly say “version difference, not an
automatic contradiction”. Hard numeric/date contradictions for the same
version are `is_contradiction: true`.

### 1.5 Persistence

Schema v2 adds three tables without touching existing ones:

| table | purpose |
| --- | --- |
| `claims` | one row per atomic claim, run id, ordinal, text, source sentence, kind, status, method, strength, explanation, attributes JSON |
| `claim_evidence` | claim → chunk link with role, score, rank and retrieval method |
| `evidence_conflicts` | passage-to-passage comparison, kind, contradiction flag, chunk ids, detail JSON |

Migration (`backend/app/services/migration.py`):

- `SCHEMA_VERSION = 2`; `user_version` is only advanced after required tables and
  columns are verified.
- Idempotent: every DDL statement uses `IF NOT EXISTS`; re-running does nothing.
- A file backup is written to `backend/backups/ragflow-<UTC>.db` before any
  schema change, and backups are integrity-checked.
- Startup performs an integrity check and logs preserved counts.
- No reset, no drop, no table rebuild; documents, chunks, embeddings and query
  history are untouched.

Verified live database after all CP3-C work:

```
user_version 2
integrity    ok
documents    4
chunks       228
chunk_embeddings 228
query_runs   29   (21 before CP3-C)
claims       188
claim_evidence 336
evidence_conflicts 4 (0 hard contradictions, 4 version differences)
```

Backups present: `ragflow-20261129T155219Z.db`, `ragflow-20261129T172733Z.db`
(the second is the verified pre-v2 snapshot: 4 documents, 228 chunks, 21 runs).

API changes:

- `POST /api/ask` persists claims, validated evidence links and conflicts.
- `GET /api/runs/{run_id}/verification` returns stored claim results.
- `GET /api/verification/latest` returns the newest stored run with claims, so
  the workspace survives a browser or API restart.
- `GET /api/stats` adds `claims`, `supported_claims`, `contradicted_claims`,
  `insufficient_claims` from persisted rows.
- Deleting a document also removes its claim evidence links and affected
  conflict rows; claims remain as run history.

### 1.6 Claim workspace frontend

`frontend/app/verification/page.tsx` plus rewritten
`components/reliability-scorecard.tsx` and `components/evidence-graph.tsx`.

- Claim cards with ordinal, status, evidence strength, method and best-evidence
  source line; status-coloured borders and filter tabs with real counts.
- Evidence inspector: claim status, strength, method, source sentence,
  explanation, version differences, supporting and contradicting evidence lists.
  Selecting an evidence row expands its full text; “Open source” opens the
  DocumentExplorer at that document and chunk, tagged `claim evidence`.
- Contradiction screen: version vs contradiction badge, both documents,
  versions, effective dates, values, methods, ranks, topic overlap, and
  per-side source links. Version differences carry the explanatory note.
- Evidence graph: question → answer → claim → supporting/contradicting evidence
  → document → page → chunk, every edge from the stored run. Claim nodes sync
  the inspector and card list; evidence buttons open the document and page.
  Expand/collapse all claims is available.
- Scorecard: total, supported, contradicted, insufficient, cited passages,
  passage conflicts, evidence coverage, versions compared, model-assisted
  claims, invalid citations, method and a plain-language summary. A
  “How each value is calculated” disclosure explains every count and states
  explicitly that this is not a validated reliability score and that model
  confidence is not correctness.
- Method panel: decomposition method, verification method, assisted claim
  count, invalid citation ids, and an explicit heuristic limitation notice.
- Restored runs hide retrieval-time context metrics that were never persisted
  instead of reconstructing them; invalid citation ids show “not stored”.

Design uses the existing tokens, spacing, card and badge system; no new
animation or fabricated result state was added.

---

## 2. Automated verification

```
cd backend && .venv/bin/python -m pytest -q
55 passed in 0.60s

cd frontend && npx tsc --noEmit
exit 0

cd frontend && npm run build
✓ Compiled successfully; 13/13 static pages generated
```

All 36 pre-CP3-C tests still pass; CP3-C added 19 tests in
`backend/tests/test_claim_verification.py`:

- atomic decomposition, compound sentences, multiple claims per sentence,
  clause boundaries, non-factual/question exclusion, citation markup stripping;
- supported, contradicted, insufficient outcomes; numeric/date conflicts in the
  same version; numeric differences across versions not contradicted;
- invalid citation ids filtered; evidence attribution; missing Ollama fallback;
- duplicate passages collapsed to one claim with both evidence links;
- persistence via API, migration idempotency, schema version;
- version comparisons and date extraction.

---

## 3. Click-by-click verification

Environment: local backend `127.0.0.1:8000`, frontend `127.0.0.1:3000`, Chromium
preview at 1440×900 (desktop) and 390×844 (mobile). Data shown came from real
`/api/ask` runs; no mocked UI state.

### Desktop (1440×900)

| Control | Action | Result |
| --- | --- | --- |
| Restored run header | reload `/verification` after clearing session storage | 9-claim run restored from `GET /api/verification/latest`; “Restored from database” badge shown |
| Status tabs | Contradicted | 0 cards, “No contradicted claims” empty state |
| Status tabs | All | 9 cards, counts unchanged |
| Claim card #4 | click | selection ring moves; inspector becomes Claim #4 with matching text |
| Inspector evidence row | click second row | row expands; 3-line clamp removed |
| Inspector “Open source” | click | DocumentExplorer opens `2024_university_attendance_policy.txt`, chunk tagged `claim evidence` |
| Graph claim #2 | click | graph selection and card selection move to #2; inspector becomes Claim #2 |
| Graph “Open document & page” | click | DocumentExplorer opens the 2024 document at the linked chunk |
| Conflict screen “Open source” (both sides) | click | left opens 2024 policy, right opens 2025 policy |
| Scorecard | scroll / inspect | 100% ring label fits; 9/9/0/0 cells, cited passages, version chip, model-assisted count |
| Contradiction screen | inspect | “Version difference”, 75% vs 80%, effective session 2024–2025 vs 2025–2026, per-side method/rank |
| Horizontal layout | measure | two columns 663 px / 427 px, `scrollWidth 1430 ≤ 1440` |

### Mobile (390×844)

| Control | Action | Result |
| --- | --- | --- |
| Status tabs | Contradicted, Insufficient | correct empty states, no overflow |
| Status tabs | All | 9 cards |
| Status tabs wrap | measure | 2 rows, `scrollWidth 304 = clientWidth`, no clipped “Insuffic” tab |
| Claim card #3 | click | inspector title/claim text update to Claim #3 |
| Inspector “Open source” | click | correct 2025 document and chunk with `claim evidence` badge |
| Evidence rows | select second | expands; selection moves |
| Graph claim #2 | click | inspector and card list sync to #2 |
| Graph “Open document & page” | click | correct 2024 document |
| Graph “Show all N claims” | click | 9 branches expanded, label becomes “Show fewer claims”; collapsing restores 6 |
| Contradiction “Open source” both sides | click | 2024 and 2025 documents respectively |
| Scorecard disclosure | open | 7 calculation definitions visible |
| Claim list “Show 10 more of 27” | click twice | 10 → 20 → 27 cards; control disappears at the end |
| “Ask another” | click | navigates to `/workspace` |
| Horizontal layout | measure | `scrollWidth 380 ≤ 390` at every inspected section |

Screenshots are stored in `.ragflow-run/screenshots/` (not committed, matching the
CP3-B convention):

| file | view |
| --- | --- |
| `cp3c-desktop-overview.png` | 1440 px: header, filter tabs, claim cards, scorecard |
| `cp3c-desktop-scorecard-v2.png` | 1440 px: coverage ring, counters, version/model chips |
| `cp3c-desktop-graph.png` | 1440 px: question → answer → claim → evidence → document/page |
| `cp3c-desktop-conflicts.png` | 1440 px: version comparison and verification method |
| `cp3c-mobile-claim-list.png` | 390 px: wrapped status tabs and claim cards |
| `cp3c-mobile-scorecard.png` | 390 px: scorecard counters and coverage |
| `cp3c-mobile-graph.png` | 390 px: stacked graph branches |
| `cp3c-mobile-conflicts.png` | 390 px: side-by-side conflict comparison stacking vertically |

### Defects found during click testing (fixed)

1. **Persisted runs never hydrated.** The workspace provider returned early when
   session storage was empty, so `/verification` showed “No verification
   results yet” after a restart. It now validates a cache only when present and
   otherwise fetches the latest persisted run.
2. **Version drift reported as contradiction.** A 75% claim from the 2024 policy
   listed the 2025 80% passage as contradicting evidence. Numeric comparison now
   requires comparable versions; the same case is a version difference.
3. **Duplicate claims from duplicate files.** Two uploaded copies of the same PDF
   produced 44 claims, every one duplicated. Duplicate claim text is collapsed
   before verification, with both passages kept as evidence.
4. **Restored metadata under-reported.** Model-assisted count came back as 0
   after reload, and invalid citation ids as a misleading 0. Assisted count is
   now derived from persisted claim methods; invalid ids display “not stored”.
5. **Visual:** coverage ring label overflowed the SVG on desktop; evidence tabs
   clipped on mobile; graph claim cards stretched to the evidence column height.
   All three were corrected and rechecked.

---

## 4. Acceptance criteria

| Criterion | State |
| --- | --- |
| Claims genuinely decomposed (not one per sentence) | Met — clause/coordination rules, compounds tested |
| Each claim independently evaluated | Met — per-claim verification rows and evidence links |
| All evidence references valid | Met — retrieval ids filtered at verification, persistence and model-citation layers |
| Contradictions identifiable | Met — same-version numeric/date conflicts; version drift separated |
| Verification results persist | Met — claims, links and conflicts stored; reload endpoint |
| Evidence graph uses real relationships | Met — built only from stored claims/links/chunks/documents |
| Scorecard uses stored results | Met — every value from stored claims/conflicts/per-run metadata |
| Existing retrieval functionality intact | Met — 55/55 tests, no retrieval code path replaced |
| Regression tests pass | Met — 55 passed |
| Production build passes | Met — `next build` succeeded |

---

## 5. Limitations (explicit)

- Verification is **lexical/heuristic**, not entailment. Paraphrase, negation,
  irony or implicit meaning can still be misread; a supported result is evidence
  coverage, not proof.
- Decomposition is rule-based English sentence/clause segmentation. Enumerations
  can remain grouped, and unusual punctuation can split or merge claims.
- Contradiction detection depends on extracted numbers/dates and session
  labels. A conflict is only reported when the period/version is comparable;
  undated claims against dated evidence are deliberately sent to INSUFFICIENT
  rather than contradicted.
- Version/effective-date extraction covers the corpus patterns present
  (`Academic session 2024–2025`, years, dates) and is not a general policy
  versioning model.
- Invalid citation ids are transient run metadata; they are not persisted, so
  reloaded runs show “not stored”. Model-assisted claims are derived from stored
  methods and remain accurate.
- Demo mode reproduces retrieved excerpts as the answer, so every extracted claim
  tends to be supported. This is a property of demo generation, not of the
  verifier; live Ollama runs exercise the assisted path.
- TXT uploads have no page metadata; the UI shows “page not recorded” rather than
  inventing a page.
- One legacy persisted claim from a pre-fix CP3-C run still has status
  CONTRADICTED (the cross-version case above). It is real stored history and was
  left untouched; new runs do not reproduce it. This is why `/api/stats` reports
  one contradicted claim.
- The corpus contains two identical uploaded copies of
  `AUP-AnnualReport2023-24.pdf`; retrieval can return both, which is why duplicate
  claim collapsing was added. The duplicate document itself was not deleted.
- Click testing covered the visible controls listed above; browser back/forward,
  keyboard-only navigation and screen-reader traversal were not exhaustively
  tested. Colors and spacing were checked at the two named widths only.
