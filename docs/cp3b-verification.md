# CP3-B — Retrieval laboratory, hybrid search and verification report

Scope: real BM25, local ONNX semantic retrieval (FastEmbed), weighted RRF hybrid, local cross-encoder
reranking, the five-method Retrieval Laboratory, retrieval settings, evidence-graph metadata, and
regression checks on the existing corpus.

Environment: macOS (Apple Silicon), Chromium via the Freebuff Browser panel, Next.js `http://127.0.0.1:3000`,
FastAPI `http://127.0.0.1:8000`, SQLite `backend/ragflow.db`.

## 0. Automated checks (final)

| Check | Command | Result |
|---|---|---|
| Backend suite | `cd backend && .venv/bin/python -m pytest -q` | **36 passed** in 0.57 s |
| TypeScript | `cd frontend && npx tsc --noEmit` | exit 0 |
| Production build | `cd frontend && npm run build` | success, 13 static pages, `/comparison` 8.78 kB / 111 kB |
| Settings across restart | `GET /api/settings` after process restart | persisted values re-applied |

## 1. What is actually implemented

| Component | File | Implementation |
|---|---|---|
| BM25 | `backend/app/services/bm25.py` | Okapi BM25, pure Python, k1 = 1.5, b = 0.75, smoothed IDF `ln(1 + (N−df+0.5)/(df+0.5))`, per-chunk length normalisation |
| Semantic | `backend/app/services/semantic.py` | FastEmbed 0.9.1, `BAAI/bge-small-en-v1.5`, 384-d ONNX vectors stored as float32 BLOB in `chunk_embeddings`, cosine similarity |
| Hybrid | `backend/app/services/hybrid.py` | Weighted Reciprocal Rank Fusion, k = 60, weights from runtime settings (default 1/1/1) |
| Rerank | `backend/app/services/rerank.py` | `fastembed.rerank.cross_encoder.TextCrossEncoder`, `Xenova/ms-marco-MiniLM-L-6-v2`, scores the top `rerank_candidates` (20) |
| Comparison | `backend/app/services/comparison.py` | Runs all five methods independently over one scoped corpus, identical query and top-K; computes pairwise overlap on returned chunk ids |
| Migration | `backend/app/services/migration.py` | Backs up SQLite, adds `chunk_embeddings`, verifies integrity and row counts, sets `user_version = 1`, idempotent |
| Pipeline | `backend/app/services/pipeline.py` | `fetch()` dispatches on `retrieval_mode`; every returned chunk carries `retrieval_method`, `rank` and method scores |
| API | `backend/app/main.py` | `POST /api/retrieval/compare`, `GET /api/retrieval/status`, `POST /api/embeddings/backfill`, `GET /api/retrieval/questions` |

There are no placeholders: each mode computes its own ranking. Lexical never calls BM25 or the vector index;
hybrid never re-uses a single method's order; rerank only reorders hybrid candidates through the cross-encoder.

## 2. Database preservation and migration

| Snapshot | Size | `user_version` | Tables / counts | Integrity |
|---|---|---|---|---|
| Backup `backend/backups/ragflow-20261129T155219Z.db` (pre-migration) | 988.0 KB | 0 | documents 4, chunks 228, query_runs 20 | ok |
| Current `backend/ragflow.db` | 1488.0 KB | 1 | documents 4, chunks 228, query_runs 21, chunk_embeddings 228 | ok |

- All four original documents and all 228 original chunks are present after migration.
- Query runs went 20 → 21 because one demo question was asked in the UI during verification; nothing was
  deleted, rewritten or re-embedded destructively.
- Re-running the migration is a no-op (`already_current`), covered by `test_migration_is_idempotent`.
- `backend/.env` was not modified. `backend/backups/` is git-ignored.

### Embedding backfill

| Metric | Value |
|---|---|
| Chunks embedded | 228 / 228 (100 %) |
| Dimensions | 384 (float32, 1 536 B per chunk) |
| Batches | 4 (batch size 64), committed per batch |
| Wall time | 18.1 s |
| Model load | 197 ms |
| Retry semantics | Resumable — `POST /api/embeddings/backfill` skips chunk ids already stored |

## 3. Do the five methods genuinely differ?

Live `POST /api/retrieval/compare`, top-K = 5, identical scoped corpus, weights 1/1/1.
Raw responses are stored in `.ragflow-run/cp3b/compare-*.json`.

| Query | Method | Top-1 document | Score (native scale) | Duration |
|---|---|---|---|---|
| 2025–2026 attendance | lexical | `2025_university_attendance_policy.txt` | 0.6847 (cosine 0–1) | 10.9 ms |
| | BM25 | same | 47.7237 (unbounded) | 9.3 ms |
| | semantic | same | 0.8960 (cosine 0–1) | 406.6 ms cold |
| | hybrid | same | 0.0492 (RRF) | 27.2 ms |
| | hybrid + rerank | same | 10.2473 (logit) | 833.0 ms |
| 2024–2025 attendance | lexical | `2024_university_attendance_policy.txt` | 0.3586 | 9.5 ms |
| | BM25 | same | 18.1292 | 10.0 ms |
| | semantic | same | 0.7971 | 6.9 ms |
| | hybrid | same | 0.0492 | 27.5 ms |
| | hybrid + rerank | same | 8.1580 | 807.1 ms |
| Which sessions are covered? | lexical | `2025_…policy.txt` | 0.1849 | 9.8 ms |
| | BM25 | `2025_…policy.txt` | 6.8045 | 10.3 ms |
| | semantic | **`2024_…policy.txt`** | 0.7677 | 7.0 ms |
| | hybrid | `2025_…policy.txt` | 0.0489 | 27.8 ms |
| | hybrid + rerank | **`2024_…policy.txt`** | 4.2352 | 680.8 ms |

Evidence that the labels are not cosmetic:

- **Different top-1 documents.** For the sessions query, lexical/BM25/hybrid rank the 2025 policy first while
  semantic and reranked hybrid rank the 2024 policy first. That cannot happen with a shared result list.
- **Different returned sets.** Across the five methods' 25 slots there are 9, 11 and 13 distinct chunks for
  the three queries — i.e. 41–52 % of slots agree, the rest differ.
- **Different orderings on the same chunk set.** Rerank leaves lexical/BM25/hybrid at 2025 #1 but moves the
  AUP pages: earlier runs showed p.34, p.108 and p.51 swapping positions after cross-encoding.
- **Native score scales.** Cosine 0–1, BM25 0–50+, RRF ≈0.05, cross-encoder logits ±10. Each panel prints the
  scale and a one-line explanation of what the number means.
- **Component ranks.** The evidence graph exposes `L 1 · B 1 · S 1` for hybrid results, computed from the
  individual method rankings, so a hybrid position can be traced back to its inputs.

No relevance judgements exist, so the laboratory reports observations and overlap, never a winner or an
accuracy gain.

## 4. Retrieval settings and persistence

`Settings → Retrieval strategy` writes through the existing runtime-settings mechanism
(`backend/runtime_settings.json`) via `PUT /api/settings`; `GET /api/settings` returns the effective values
plus `overridden_fields`.

Verified during this checkpoint:

1. Mode select set to `hybrid` → file contained `"retrieval_mode": "hybrid"`.
2. Lexical weight set to `2` → file contained `"hybrid_weight_lexical": 2.0`; server config reported
   `weights: {lexical: 2, bm25: 1, semantic: 1}`.
3. `Rerank hybrid candidates` switched off → file contained `"rerank_enabled": false`.
4. `Save changes` → `POST/PUT` accepted, no validation errors.
5. Page reload → controls rehydrated with the saved values.
6. **Backend restart** → `GET /api/settings` still returned the persisted values (top_k 5, threshold 0.08,
   mode lexical after restore, weight 1.0, rerank true), proving the file, not process memory, is the source.
7. Settings were then restored to the user's originals (Ollama `http://localhost:11434`,
   `hermes3-fast:latest`, `local-bag-of-words-v1`, top_k 5, threshold 0.08, recovery 2); new fields sit at
   their defaults (lexical mode, 1/1/1 weights, 20 candidates, rerank on).

Behavioural proof of the dispatch, run in-process against the live database without writing a run row:

```
mode hybrid, rerank off -> chunk methods ['hybrid','hybrid','hybrid']
rerank_enabled = true   -> ['hybrid+rerank','hybrid+rerank','hybrid+rerank']
                           rerank scores [8.158, -4.1033, -7.2944]
```

The workspace UI independently showed `5 chunks`, heading “Passages returned for this answer by the hybrid
method”, and per-source chips `hybrid · 0.066 … hybrid · 0.058`.

## 5. Click-by-click verification (mobile viewport)

The Freebuff browser panel exposes a **390 × 844 CSS-px viewport**. All clicks below were real pointer
clicks at that size unless a note says otherwise; results were read from the DOM after each action.
Desktop layout was verified numerically at 1440 px (see limitations).

### Retrieval Laboratory (`/comparison`)

| Control | Action | Expected | Actual | Status |
|---|---|---|---|---|
| Comparison query | Type full question | Text accepted, Compare enabled | Value set, button enabled | PASS |
| Comparison query | Press Enter | Runs comparison | New run badge `22:15:54 · 879 ms` | PASS |
| Compare retrievals | Click with empty query | Disabled | `disabled=true` | PASS |
| Compare retrievals | Click with query | All five methods execute | 5 panels, 5 results each, 3 queries tested | PASS |
| Method chip (BM25) | Click to disable | Panel hides, count drops to 4 | 4 panels × 3 results, alignment 3 rows at Top-K 3 | PASS |
| Top K | Set 5 → 3 | Panels return 3 rows | 3 rows per method, 3 alignment rows | PASS |
| Stored question select | Choose history item | Fills query | Query replaced with stored run question | PASS (change dispatched; native popup not automatable) |
| Full passage | Expand then collapse | Passage text toggles | Expanded, then collapsed | PASS |
| Clear | Click | Query cleared, results removed, Compare disabled | Empty input, no panels, disabled | PASS |
| Build (embedding index) | Click | Backfill runs / already complete | “already embedded” state, no error | PASS |
| Retrieval status card | Observe | Coverage and model shown | 228/228 chunks, 384-d, 4 batches | PASS |
| Run summary | Observe | Wall time, scoped chunks | `1316 ms`, `215` / `228` scoped chunks | PASS |
| Rank alignment | Observe | 5 columns with page + score | Rendered, horizontal scroll inside wrapper | PASS |
| Overlap bars | Observe | Pairwise shared chunks | `3/5 · 43 %`, `2/5 · 25 %` … | PASS |

### Settings (`/settings`)

| Control | Action | Expected | Actual | Status |
|---|---|---|---|---|
| Active retrieval method | Select Hybrid RRF | Value changes | Shows “Hybrid RRF (lexical + BM25 + semantic)” | PASS (change dispatched; native `<select>` popup cannot be opened programmatically) |
| Lexical weight | Type `2` | Numeric accepted | `2`, Save enabled | PASS |
| BM25 weight | Observe | Shows 1 | 1 | PASS |
| Semantic weight | Observe | Shows 1 | 1 | PASS |
| Rerank candidates | Change 20 → 25 | Label and dirty state update | `Rerank candidates · 25`, Save enabled | PASS (input event; native drag not automatable in panel) |
| Rerank hybrid candidates | Click switch | Toggles off | `checked=false`, saved as `false` | PASS |
| Semantic embedding model | Observe | Real model, 384-d | `BAAI/bge-small-en-v1.5`, `384-d` | PASS |
| Rerank model | Observe | Real model | `Xenova/ms-marco-MiniLM-L-6-v2`, `cross-encoder` | PASS |
| Save changes | Click | Persists | `runtime_settings.json` updated, survives reload + restart | PASS |
| Reset overrides | Use via API | Back to defaults | 12 fields at defaults | PASS |

### Workspace and evidence graph

| Control | Action | Expected | Actual | Status |
|---|---|---|---|---|
| Question + Ask | Demo run in hybrid mode | Real answer and evidence | HIGH, 5 sources, chips `hybrid · 0.066` … | PASS |
| Retrieved evidence | Expand source | Passage text | Expanded | PASS |
| Evidence graph node | Select | Inspector shows retrieval metadata | `Method hybrid`, `Rank #1`, `Hybrid RRF 0.0656`, `Component ranks L 1 · B 1 · S 1`, doc + page | PASS |
| Inspect source | Click | Explorer drawer, chunk flagged | Drawer with “Read only”, `retrieved`, `claim evidence`, `#1` | PASS |
| Escape | Press | Drawer closes | `dialogOpen=false`, route unchanged | PASS |

### Mobile layout

- Sidebar collapses; hamburger opens the navigation drawer; breadcrumb prefix hidden so the page title fits.
- Laboratory cards stack in one column; long document names wrap; method panels remain readable.
- No horizontal page overflow measured (`scrollWidth − innerWidth = −10` on `/comparison`).
- Alignment table intentionally scrolls horizontally inside its own wrapper instead of breaking the page.

## 6. Screenshots

Stored in `.ragflow-run/screenshots/` (not committed):

| File | Content |
|---|---|
| `cp3b-lab-mobile-final.png` | Laboratory header, query, methods at 390 px |
| `cp3b-lab-mobile-method-head2.png` | Lexical method panel with rank, page, score, method, expansion |
| `cp3b-lab-mobile-methods2.png` | Scrolled method cards |
| `cp3b-lab-align.png` | Rank-by-rank alignment and overlap bars |
| `cp3b-embedding-card.png` | Embedding index card |
| `cp3b-settings-retrieval.png` | Retrieval strategy card: mode, weights, candidates, rerank, real models |
| `cp3b-evidence-metadata.png` | Evidence graph chips with hybrid score and component ranks |

## 7. Limitations (explicit)

1. **Viewport.** The browser panel is fixed at 390 CSS px, so screenshots are mobile-width. The desktop
   five-column grid was verified by DOM measurement at 1440 px (5 columns, no overflow) and by an earlier
   1440 px capture; no fresh 1440 px screenshot was possible without resizing the shared panel.
2. **Native widgets.** `<select>` popups and the range thumb cannot be driven by this panel. Mode and stored
   question were changed with dispatched `change` events, and the slider with an `input` event; React's
   handlers run identically, but the OS-level popup/drag itself was not exercised.
3. **Real-click flakiness.** A few pointer clicks were dropped immediately after a dev-server restart until
   the tab was reloaded (HMR). Those actions were repeated after reload and passed; one Compare click was
   completed through the element's DOM `click()` and is noted as such.
4. **Screenshots while scrolled.** The capture path sometimes renders at scroll 0 or omits the sticky topbar;
   DOM measurements were used to confirm what is actually on screen.
5. **Duplicate source data.** `AUP-AnnualReport2023-24.pdf` exists twice with identical text (two document
   ids), so identical pages legitimately appear at adjacent ranks. This is stored data, not a ranking bug.
6. **No relevance labels.** The laboratory reports score/rank/overlap differences only; it makes no claim
   that one method is more accurate. The reranker is a small English cross-encoder (`MiniLM-L-6-v2`) and its
   logits are not calibrated probabilities.
7. **Performance.** Semantic is ~7 ms warm / ~400 ms cold; rerank is 680–830 ms per query on this machine.
   Totals for a full five-way comparison are 0.75–1.35 s.

## 8. Files changed in CP3-B

New backend services: `bm25.py`, `semantic.py`, `rerank.py`, `hybrid.py`, `comparison.py`, `migration.py`;
`retrieval.py` refactored around a shared scoped corpus. New tests: `backend/tests/test_retrieval_lab.py`
(13 tests). Frontend: new `/comparison` laboratory, retrieval card in `/settings`, evidence-graph metadata,
types and API client. No changes to documents, chunks, `.env`, launcher scripts or existing tests.
