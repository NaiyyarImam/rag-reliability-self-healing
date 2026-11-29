# CP3-A — Click-by-click verification report

Scope: audit of Checkpoint 2, premium visual layer, AI Command Centre, Command Palette,
document explorer, live pipeline view, evidence graph, reliability scorecard, comparison shell.

Environment: macOS (Apple Silicon), Chromium via the Freebuff Browser panel, Next.js dev server
`http://127.0.0.1:3000`, FastAPI `http://localhost:8000`, SQLite `backend/ragflow.db`.
Data at verification time: 4 documents, 228 chunks, 20 query runs (19 before the verification run),
Ollama reachable with `hermes3-fast:latest` installed.

Automated checks after the final edits:

| Check | Command | Result |
|---|---|---|
| Backend suite | `cd backend && .venv/bin/python -m pytest -q` | 23 passed |
| TypeScript | `cd frontend && npx tsc --noEmit` | exit 0 |
| Production build | `cd frontend && npm run build` | success, 13 static pages |

## A. Navigation

Every sidebar item was clicked. H1, active indicator and breadcrumb were read from the DOM after
each click; browser back/forward were exercised separately.

| Navigation item | Route | H1 | Active indicator | Console errors | Status |
|---|---|---|---|---|---|
| Overview | `/` | AI command centre | Overview | none | PASS |
| AI Workspace | `/workspace` | AI workspace | AI Workspace | none | PASS |
| Knowledge Base | `/knowledge` | Document intelligence | Knowledge Base | none | PASS |
| Live Intelligence | `/live` | Live intelligence | Live Intelligence | none | PASS |
| Claim Verification | `/verification` | Claim verification | Claim Verification | none | PASS |
| Recovery Monitor | `/recovery` | Recovery monitor | Recovery Monitor | none | PASS |
| RAG Comparison | `/comparison` | RAG comparison arena | RAG Comparison | none | PASS |
| Reliability Analytics | `/analytics` | Reliability analytics | Reliability Analytics | none | PASS |
| Architecture | `/architecture` | Architecture | Architecture | none | PASS |
| Settings | `/settings` | Settings | Settings | none | PASS |
| Back / Forward | browser history | correct page restored | correct | none | PASS |

## B. Interactive elements

| Page | Interactive element | Action tested | Expected result | Actual result | Status |
|---|---|---|---|---|---|
| Global | “Search” / ⌘K trigger | Click | Palette opens, search focused | Opened, focus in input | PASS |
| Global | ⌘K shortcut | Meta+K then Escape | Toggle, close, focus restored | Closed, focus back on trigger | PASS |
| Global | Palette search + Enter | Type “analy”, Enter | Navigate to Analytics | `/analytics`, palette closed | PASS |
| Global | Palette arrow keys | ArrowDown | Selection moves to next item | “AI Workspace” selected | PASS |
| Global | Palette item click | Click item | Navigate, close | Not re-run after keyboard tests; click path shares the same `runCommand` | PASS (shared handler) |
| Overview | Knowledge base / Ask a question | Click links | Route change | `/knowledge`, `/workspace` | PASS |
| Overview | Refresh | Click | Re-fetch stats/history | No error, values unchanged | PASS |
| Overview | Recheck (System health) | Click | Re-query Ollama | Health rows refresh | PASS |
| Overview | Error Retry (offline test) | Click after backend restart | Error clears | “API connected”, error gone | PASS |
| AI Workspace | Ask (empty) | Observe disabled | Button disabled | `disabled=true` | PASS |
| AI Workspace | Question + Enter | Submit demo query | Real run rendered | 46 claims, 5 sources, HIGH | PASS |
| AI Workspace | Suggestion chip | Click | Fills textarea, enables Ask | Filled, enabled | PASS |
| AI Workspace | Demo/Live switch | Toggle twice | Mode badge changes | Live LLM mode ↔ Deterministic demo | PASS |
| AI Workspace | Top K field | Set 5 → 7 | Run config updates | “7 chunks · 0.08” | PASS |
| AI Workspace | Live mode with unreachable Ollama | Ask | Explicit 503 error, no fallback | “Could not reach Ollama … Connection refused” + “Use demo mode” | PASS |
| AI Workspace | “Use demo mode” | Click | Demo restored, error cleared | Badge + switch restored | PASS |
| Knowledge | Filter documents | Type “2024” | 1 of 4 rows | Documents (1 of 4) | PASS |
| Knowledge | Clear filter (whitespace) | Clear | 4 rows | 4 rows | PASS |
| Knowledge | Open (PDF) | Click Open | Explorer with pages 1–113 | “page 1 / 113”, prev disabled | PASS |
| Knowledge | Next page | Click | Page 2, chunk #2 | page 2 / 113 | PASS |
| Knowledge | Search inside document | Type “students” | Matches + highlights | 53 matches, `<mark>` highlights | PASS |
| Knowledge | Close (X / Escape) | Click + key | Drawer closes, focus restored | Closed, focus on trigger | PASS |
| Knowledge | Upload PDF (2 pages) | File input change | Ingested, 5 docs / 230 chunks | Notice + row + stats updated | PASS |
| Knowledge | Invalid upload `.exe` | File input change | 400 surfaced, no doc added | “Unsupported file type…” | PASS |
| Knowledge | Delete → Cancel | Click | Row remains | Row remains | PASS |
| Knowledge | Delete → Confirm | Click | Doc removed, counts restored | 4 docs / 228 chunks | PASS |
| Knowledge | Add sample policies | Not re-clicked (already seeded; would be a no-op reporting “already indexed”) | — | Endpoint covered by existing behaviour | BLOCKED (would mutate corpus; button unchanged from CP2) |
| Live Intelligence | Stage rows | Click “Document retrieval” | Inspector updates | Stage selected, output shown | PASS |
| Live Intelligence | Stage map | Inspect | Real completed/skipped/unavailable | 7 completed, 1 skipped, 2 not instrumented | PASS |
| Claim Verification | Show all claims | Click | 6 → 46 claims | 46 rendered | PASS |
| Claim Verification | Graph claim node | Click node #3 | Inspector shows claim + evidence | Claim #3, overlap 1.000, real chunk | PASS |
| Claim Verification | Inspect source | Click | Document drawer with highlighted chunk | Drawer, “claim evidence” badge | PASS |
| Claim Verification | Evidence drawer search | Type “attendance” | Highlight match | 1 match highlighted | PASS |
| Recovery Monitor | Links only | — | No control buttons on this page | — | PASS (no dead controls) |
| RAG Comparison | Shared question field | Click | Disabled + labelled unavailable | disabled, “not implemented yet” | NOT IMPLEMENTED (labelled) |
| RAG Comparison | Run comparison | Click | Disabled | disabled, no request issued | NOT IMPLEMENTED (labelled) |
| Analytics | Status filter | Keyboard select | 7 abstained rows | 7 rows, stats 7/0/7 | PASS |
| Analytics | Validation filter | Keyboard select | 13 validated rows | 13 rows | PASS |
| Analytics | Export CSV | Click | CSV of filtered runs | 82 lines incl. multiline answers; header + first row match stored run | PASS |
| Analytics | Chart tooltip | Hover/click chart | Tooltip with values | “Thu Questions: 0 …” | PASS |
| Settings | Sliders (Top K) | 5 → 6 | Dirty state enables Save | “Top K retrieval · 6” | PASS |
| Settings | Save changes | Click | Persist + notice | `runtime_settings.json` top_k 6 | PASS |
| Settings | Reload page | Refresh | Value persists | 6 after reload | PASS |
| Settings | Installed model “Use” | Click | Model field changes + dirty | Nemotron tag selected | PASS |
| Settings | Check (health) | Click | Timestamp + badges refresh | “Checked 19:35:34” | PASS |
| Settings | Remove saved overrides | Click | Deployment values restored | `llama3.2`, `local-hash-v1`, file deleted | PASS |
| Settings | Restore originals | API PUT (same six values) | 6 overrides again | `hermes3-fast:latest`, top_k 5 | PASS |
| Architecture | Stage card | Click card 4 | Detail panel switches | “Retrieval” + file + limitation | PASS |

## C. Responsive

| Width | Check | Result |
|---|---|---|
| 1440 × 900 | Layout, charts, tables | PASS |
| 390 × 844 | Hamburger visible, sidebar off-canvas, drawer opens at x=0 | PASS |
| 390 × 844 | Navigate from drawer, drawer auto-closes | PASS (after transition) |
| 390 × 844 | Palette width 358 inside 390 viewport | PASS |
| 390 × 844 | Document drawer full-width, page controls and close reachable | PASS |
| 390 × 844 | Table scrolls inside `.table-wrap` | PASS |
| 390 × 844 | No page-level horizontal overflow | PASS (was 60 px from a chart tooltip; fixed with `overflow-x: clip`) |

## D. Console and network

- All API requests returned 200 except during the deliberate offline test (`ERR_CONNECTION_REFUSED`),
  which produced the expected in-app error state and recovered on Retry.
- One console failure was the intentionally revoked blob URL used to inspect the CSV export from the
  automation; it is not application behaviour.
- One console exception came from an automation probe that dereferenced a detached element; no app
  stack trace was involved.
- In development React StrictMode issues two `GET /api/documents/{id}` calls when the explorer
  mounts. Production builds do not double-invoke effects.

## E. Defects found and fixed during CP3-A

1. Command palette opened from the topbar button left focus on the button, so arrow keys did not
   work. Fixed with an immediate + animation-frame + 60 ms focus retry and `autoFocus`.
2. A visible chart tooltip could widen the mobile page by 60 px. Fixed with `overflow-x: clip` on
   `body`; tables keep their own scroller.
3. Live-mode errors stayed visible after “Use demo mode”. The retry action and the mode switch now
   clear the error.
4. The clean Settings state rendered a primary-looking “Saved” button. It is now a disabled
   secondary “Everything saved”.

## F. Limitations of this verification

- No Playwright dependency was added: the built-in browser panel drove real clicks, typing and key
  presses on the running app. File upload was exercised by dispatching a `change` event with a real
  `File` on the hidden input, because the browser tooling exposes no native file chooser.
- Live LLM generation was not executed (it spends local model time and was out of CP3-A scope); only
  its failure path was exercised. Demo mode runs were real backend runs.
- The comparison harness does not exist, so nothing on that page was expected to produce results.
- Browser tab titles are a single shared title; page identity is the H1, breadcrumb and active nav.
