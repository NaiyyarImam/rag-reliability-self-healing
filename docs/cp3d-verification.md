# CP3-D — Intelligent Recovery and Final Decision Engine

Status: **implemented and verified locally. CP3-E has not been started.**

Scope: RAGFlow 2.0 CP3-D only — claim-specific bounded recovery, contradiction
handling, explainable final decisions, persisted attempt trails, the Recovery
Monitor, analytics, automated tests, and desktop/mobile interaction checks.

No documents, chunks, embeddings, query history, runtime settings or demo mode
were deleted or reset. `backend/.env` was not modified.

---

## 1. What was built

### 1.1 Claim-specific recovery

`backend/app/services/recovery.py` → `targeted_query()`, `recover_claim()`.

- Recovery is driven by one exact claim selected from the current verification
  result. The selector prioritises `CONTRADICTED`, then `INSUFFICIENT`, then
  supported claims below the configured evidence threshold, and never retries
  the same claim indefinitely.
- The query is constructed from the claim's own cleaned text, distinctive terms
  it does not already share with the question, its academic session/year, and —
  for later or contradicted attempts — its numbers and version/effective-date
  context. It is not a fixed suffix appended to every question.
- Retrieval calls the existing advanced stack, selected by
  `recovery_retrieval_mode`:
  - `lexical` — existing TF-IDF-style retrieval (`retrieve`);
  - `bm25` — existing BM25 index;
  - `semantic` — existing local embedding index;
  - `hybrid` — existing weighted RRF fusion;
  - `hybrid_rerank` (default) — hybrid candidates followed by the existing local
    cross-encoder; if the reranker cannot load, hybrid results are returned with
    `rerank_unavailable` recorded rather than claiming reranking succeeded.
- Candidate passages are de-duplicated by chunk id and normalized text against
  the whole original evidence set. Duplicates and budget-capped candidates stay
  in the attempt's annotated retrieval list but never consume the chunk budget.
- Only the failed claim is re-verified against the original plus newly added
  passages. Other claims are not silently re-scored.
- The attempt records the original claim snapshot, query, query strategy,
  retrieval mode, every retrieved candidate and whether it was added, added
  chunk ids, before/after verification, strengths, duration, budget snapshot,
  failure reason and attempt-level decision.

### 1.2 Contradiction handling

The CP3-C evidence graph and conflict detector remain the source of truth; CP3-D
does not replace or simplify them.

- A contradicted claim retains both `supporting_evidence` and
  `contradicting_evidence`, each with document id/name, page, chunk id, text,
  score, rank, retrieval method and version metadata when available.
- The Recovery Monitor renders both sides separately and states that the engine
  does not choose either side.
- Version differences are labelled as version differences, not automatic
  contradictions. A numeric difference across different sessions or policy
  versions does not become a hard contradiction.
- A hard conflict still blocks a RETURN decision, even if a heuristic strength
  reaches the threshold.

### 1.3 Bounded recovery

`RecoveryBudget` enforces four shared run-level limits:

| Setting | Default | Enforced as |
| --- | --- | --- |
| `max_recovery_attempts` | 2 | total recovery attempts for the run, including pre-generation context recovery |
| `max_recovery_additional_chunks` | 8 | unique added chunks across the run |
| `max_recovery_seconds` | 8.0 | recovery clock starts at the first recovery opportunity, not at question submission |
| `min_evidence_threshold` | 0.60 | minimum evidence strength for a SUPPORTED claim to be return-eligible |

`can_attempt()` checks attempts, chunks and elapsed time before each retrieval.
No loop can continue after the budget is exhausted. A zero-attempt budget
abstains immediately. Each attempt is also cut off by the remaining time and
chunk budgets.

Failure reasons are explicit: `attempt_limit`, `chunk_limit`, `time_limit`,
`no_new_unique_evidence`, `duplicate_evidence_only`, `contradiction_unresolved`,
`insufficient_after_recovery`, `below_minimum_evidence`, `timeout`, or a
retrieval exception such as `retrieval_error: ...`.

### 1.4 Final decision engine

`decide()` and `final_decision()` return:

- **RETURN** — every claim is SUPPORTED at or above the minimum evidence
  threshold, and no hard passage conflict remains.
- **RECOVER** — at least one claim is not return-eligible and the shared budget
  still permits another targeted retrieval. RECOVER is an attempt-level state,
  never the final stored run decision.
- **ABSTAIN** — a claim remains unresolved after the permitted budget, recovery
  is impossible, there are no verifiable claims, or a hard conflict remains.

A high heuristic strength alone cannot produce RETURN: status must be SUPPORTED,
the strength must meet the configured gate, and hard conflicts must be absent.
The final decision stores a human-readable reason, every claim outcome, the
budget snapshot and hard-conflict context. If the candidate answer was
generated but not returned, the submitted answer is replaced with explicit
abstention text while the claims and evidence remain available for inspection.

### 1.5 Persistence and migration

Schema `user_version = 3` adds two tables without rewriting existing rows:

| table | purpose |
| --- | --- |
| `recovery_attempts` | one row per bounded attempt: claim id/text, number, trigger, query, strategy, retrieval mode, candidate JSON, added ids, before/after claim JSON and status/strength, recovered flag, attempt decision, duration, failure reason, budget JSON |
| `run_decisions` | one row per run: RETURN/ABSTAIN, reason, claim outcomes JSON, budget JSON |

Migration (`backend/app/services/migration.py`) is additive and idempotent:
`CREATE TABLE/INDEX IF NOT EXISTS`, required-table verification, backup before
upgrade, integrity check and preserved-row counts. The existing `claims`,
`claim_evidence`, `evidence_conflicts`, `documents`, `chunks`,
`chunk_embeddings` and `query_runs` tables are not rebuilt or reset.

New endpoints:

- `GET /api/recovery/runs` — recent runs with stored decision and attempt count;
- `GET /api/runs/{id}/recovery` — complete stored run, attempt trail, final
  decision and final claim outcomes;
- `GET /api/recovery/latest` — newest stored decision with its trail;
- `GET /api/stats` — recovery attempts, successful/failed recoveries,
  abstentions, final and attempt decision distributions, plus metric
  definitions.

### 1.6 Recovery Monitor

`frontend/app/recovery/page.tsx` reads only persisted backend records. It shows:

- run selector and recent-run list with stored decision, status and attempt
  count;
- aggregate attempt count, recovered claims, remaining attempt/chunk budget and
  final decision;
- final decision reason, claim outcomes, hard-conflict context and budget;
- a recovery timeline of expandable attempt cards;
- reformed query, query strategy, retrieval mode, before/after status and
  strength, added/excluded counts, duration and failure reason;
- newly retrieved passages with document, page, method, rank, score and
  added/duplicate/budget-capped state;
- supporting and contradicting evidence for conflicted claims, with both
  documents and pages;
- attempt filters (all, recovered, not recovered, triggered by insufficient,
  triggered by contradiction, supported below threshold) and claim filters (all
  unresolved, insufficient, contradicted).

There are no simulated events, timers or animated recovery states.

### 1.7 Analytics and settings

The existing Analytics page now uses persisted rows for:

- Recovery attempts — one persisted claim-specific retrieval/re-verification.
- Successful recoveries — attempts whose claim moved from below the gate to
  return-eligible.
- Failed recoveries — attempts that did not.
- Abstentions — stored final ABSTAIN decisions.
- Final decision distribution — RETURN vs ABSTAIN per stored run.
- Attempt decision distribution — decision recorded at the end of each attempt.
- Run-level retries — existing run counters, including context recovery; this is
  deliberately labelled separately so it is not confused with persisted claim
  attempts.

Every metric has an in-page definition. Settings exposes the four new limits and
the recovery retrieval method, validated on both client and server. Runtime
overrides are stored in `runtime_settings.json`; `backend/.env` is untouched.

---

## 2. Defect found and fixed during live verification

**Symptom.** Two earlier live attempts referenced claim ids that no longer
existed. Live generation can regenerate the candidate answer after an attempt;
that creates a new claim set, while the attempt still pointed at the pre-
regeneration claim id. `pragma integrity_check` was clean, but the attempt trail
had two dangling claim references.

**Fix.** `persist_recovery()` now checks whether the attempted claim id exists.
If regeneration replaced it, the original claim is persisted as an internal
`recovery_attempt_snapshot` row containing the exact before snapshot. These rows
keep the attempt reference valid and are excluded from verification views,
latest-run lookup and all claim statistics, so users never see duplicate audit
claims. The two historical orphans were backfilled from their stored
`before_json` after taking a verified backup
(`backend/backups/ragflow-20261129T185017Z-predatarepair.db`); no attempt,
claim, evidence, document or run was deleted.

A regression test now asserts that a regenerated attempt gets a snapshot, that
the attempt still references it, and that stored verification excludes it.

Verified after the fix and a fresh live run:

```
user_version                 3
pragma integrity_check       ok
recovery_attempts             3
dangling attempt claim refs   0
```

---

## 3. Automated verification

```
cd backend && .venv/bin/python -m pytest -q
79 passed in 0.57s

cd frontend && npx tsc --noEmit
exit 0

cd frontend && npm run build
✓ Compiled successfully; 13/13 routes generated
/recovery 6.37 kB, /analytics 3.1 kB
```

The 79 tests are the 55 pre-existing tests plus 24 CP3-D tests in
`backend/tests/test_recovery.py`. The existing 55 all continue to pass.

Coverage added by CP3-D:

- targeted query derived from the claim, not a fixed suffix; later-attempt
  numeric/version context;
- BM25-only, semantic-only, hybrid and hybrid-rerank recovery paths; reranker
  fallback without claiming rerank success;
- successful recovery re-verifying the same claim; failed recovery keeping the
  original claim;
- contradictory recovered evidence retaining both sides;
- duplicate exclusion and duplicate-only failure;
- additional-chunk limit, attempt limit and timeout enforcement;
- retrieval model failure recorded without crashing;
- RETURN, RECOVER and ABSTAIN decisions; supported-but-below-threshold handling;
  final decision never remaining RECOVER;
- API persistence and read-back, stats and metric definitions, audit snapshot
  for regenerated claims, failed-recovery abstention, migration idempotency and
  schema version 3.

Existing coverage retained for missing Ollama and model failure:
`test_ollama_connection_failure_is_explicit`,
`test_missing_ollama_keeps_deterministic_result`, and the model-citation
fallback tests.

---

## 4. Live database and real recovery records

After the final live validation run:

```
documents                    4
chunks                     228
chunk_embeddings           228
query_runs                  36
claims                     211  (208 user-facing + 3 internal attempt snapshots)
claim_evidence             362
evidence_conflicts           6
recovery_attempts            3
run_decisions                4
final decisions              ABSTAIN 4
recovered attempts           0
failed attempts              3
attempt-level decisions      RECOVER 3
```

All three attempts used the configured `hybrid_rerank` mode and the shared
budget of 2 attempts / 8 chunks / 8 seconds / 0.60 minimum evidence.

| run | claim trigger | before → after | added | duration | recorded failure |
| --- | --- | --- | --- | --- | --- |
| `56c2b104…` | SUPPORTED below threshold | SUPPORTED 0.493 → CONTRADICTED 0.493 | 2 new, 3 duplicates | 1145 ms | `contradiction_unresolved` |
| `736193a6…` | INSUFFICIENT | INSUFFICIENT 0.000 → INSUFFICIENT 0.000 | 2 new | 931 ms | `insufficient_after_recovery` |
| `6c85ea62…` | INSUFFICIENT | INSUFFICIENT 0.000 → INSUFFICIENT 0.000 | 2 new, 3 duplicates | 1107 ms | `insufficient_after_recovery` |

The latest run (`6c85ea62…`) is a real Ollama run: three claims, claim 2
SUPPORTED at 0.900, claims 1 and 3 INSUFFICIENT. One targeted attempt added two
unique passages and three duplicates; the final decision is ABSTAIN because the
remaining claims did not clear the gate and the run hit its 8-second recovery
limit. The monitor shows 9,095 ms total elapsed, 1/2 attempts and 2/8 chunks
used, and the exact stored reason. The attempt's own decision is RECOVER, which
correctly reflects that budget remained at the instant the attempt ended; the
final decision is ABSTAIN. This distinction is visible in the UI and in the two
analytics distributions.

No reliability improvement is claimed from these live samples: successful
recoveries are **0** in the live database because the real attempts did not
resolve their claims. Success is covered by the automated persistence test with
a genuinely newly retrieved supporting passage, not by fabricated live data.

Backups: `ragflow-20261129T181303Z.db` (pre-v3 migration) and
`ragflow-20261129T185017Z-predatarepair.db` (before historical reference
repair). Existing documents, chunks, embeddings, query history and settings are
preserved.

---

## 5. Click and interaction verification

Environment: backend `127.0.0.1:8000`, frontend `127.0.0.1:3000`, Chromium
preview at 1440×900 desktop and 390×844 mobile. All data came from real stored
runs.

### Desktop (1440×900)

| Control | Action | Result |
| --- | --- | --- |
| Run selector | choose another stored run | header, attempts, claims and final decision all changed to that run's persisted records |
| Recent-run row | click | same run loaded; active row highlighted |
| Refresh records | click | refetched `/api/recovery/runs` and latest stored data |
| Attempt card header | expand | reformed query, before/after, new passages and failure reason shown |
| Attempt card header | collapse | details hidden; summary retained |
| Evidence row | expand | full passage text, document/page, method and score shown |
| Evidence row | collapse | returns to summary |
| Attempt filter | All / Recovered / Not recovered / Insufficient / Contradicted / Supported below threshold | real counts and empty states; no fabricated events |
| Claim filter | All unresolved / Insufficient / Contradicted | matching persisted claim outcomes only |
| Settings recovery sliders | adjust each limit | values changed and saved through the existing settings flow |
| Settings retrieval method | choose each mode | persisted; server validation rejects unknown values |
| Analytics status filter | change | history table and run-level counters update |
| Analytics recovery cards | inspect | 3 attempts, 0 successful, 3 failed, 4 abstentions, ABSTAIN 4 after the final live run |
| Layout | measure | `scrollWidth 1430 ≤ 1440`; no horizontal overflow |

### Mobile (390×844)

| Control | Action | Result |
| --- | --- | --- |
| Run selector and filters | open/choose | controls stay within one column and load real records |
| Attempt cards | expand | content stacks; query and evidence text wrap without horizontal scroll |
| Evidence rows | expand | document/page and passage remain readable |
| Claim outcomes | inspect | status, strength and final decision stack cleanly |
| Settings recovery controls | adjust | sliders and select remain usable |
| Analytics cards | inspect | metric cards stack in two columns |
| Layout | measure | `document.documentElement.scrollWidth = 380 ≤ 390`; content width 344 px, no overflow |

Click-test limitation: the preview harness's pointer-click often did not dispatch
React handlers. Controls were therefore activated with DOM `element.click()` and
native property setters plus `change`/`input` events, after locating the actual
rendered element. This verified handlers, state transitions, requests and
rendered results, but **not pointer hit-testing or z-index interception**.
Desktop and mobile geometry were measured separately. Pointer behavior should
still be confirmed by a human in the browser.

Screenshots in `.ragflow-run/screenshots/` (not committed):

| file | view |
| --- | --- |
| `cp3d-recovery-desktop-live3.png` | 1440×900: latest real run, attempt timeline, before/after, new query, final decision and claim outcomes |
| `cp3d-recovery-desktop-final.png` | earlier desktop capture with evidence expansion and filters |
| `cp3d-recovery-mobile-final.png` | raw 2880×1800 preview-surface capture; content occupies the left area, remaining canvas is a capture artifact |
| `cp3d-recovery-mobile-cropped.png` | cropped left 800×1688, readable single-column layout; browser badges overlay the header/timeline heading |

The black area in the raw mobile capture and the overlaid browser badges are
preview-tool artifacts, not page overflow or page content.

---

## 6. Acceptance criteria

| Criterion | State |
| --- | --- |
| Recovery is claim-specific | Met — one exact unresolved claim per attempt; claim id persisted |
| Retrieval uses the existing advanced system | Met — lexical, BM25, semantic, hybrid and hybrid+rerank paths reuse existing modules |
| Recovery is bounded | Met — attempts, unique added chunks, seconds and evidence threshold enforced |
| Every attempt is persisted | Met — three live attempts with full trail; audit snapshots keep regenerated references valid |
| Final decisions are explainable | Met — RETURN/ABSTAIN with reason, claim outcomes, budget and conflict context |
| Abstention works correctly | Met — unanswered claims, exhausted budget, time limit and hard conflicts all abstain |
| Existing claims and evidence remain intact | Met — no deletion/reset; CP3-C tables preserved; backup before repair |
| Existing 55 tests pass | Met — 79 total passed |
| New tests pass | Met — 24 CP3-D tests |
| Frontend production build passes | Met — 13/13 routes |
| New interactions tested | Met with the pointer-click limitation stated above |

---

## 7. Limitations (explicit)

- Recovery quality is bounded by the existing lexical/BM25/semantic retrieval
  and the rule-based verifier. A recovered claim is evidence coverage, not proof;
  a high strength is not factual correctness.
- The local reranker can be unavailable; the fallback is recorded, but its
  absence may reduce candidate quality.
- The recovery clock is wall-clock and includes retrieval, reranking and
  re-verification. On a slow local model or machine, the 8-second budget can
  stop recovery before the configured attempts/chunks are exhausted; the UI
  reports the time-limit reason rather than pretending the budget was unused.
- Live regeneration can change the final claim set. The original attempt claim
  is retained only as an internal audit snapshot; the monitor presents the
  persisted attempt snapshot and the final claim outcomes separately.
- Successful live recovery is not demonstrated in the current corpus: real
  attempts remained insufficient or contradicted. The success path is verified
  by automated tests using a genuinely new supporting passage. No live metric
  was altered to suggest otherwise.
- Analytics' “Run-level retries” includes context-recovery counters and is not
  the same as persisted claim attempts; the page labels and defines both.
- Pointer hit-testing was not proven by the automation harness; DOM activation
  and layout measurements were used. Keyboard-only and screen-reader traversal
  were not exhaustively tested.
- Only desktop 1440×900 and mobile 390×844 were checked. Colors, spacing and text
  wrapping at other widths were not exhaustively reviewed.
- Historical pre-CP3-D runs have no decision row where they predate this schema;
  the analytics fallback uses stored run status for those legacy rows, as
  defined by the metric.
