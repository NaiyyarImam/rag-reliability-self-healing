# RAGFlow

RAGFlow is a local reliability-focused RAG prototype. It ingests PDF, TXT, and DOCX documents, keeps source metadata, retrieves passages, checks context and answer claims, runs bounded recovery, and abstains when available evidence is inadequate.

## System requirements

- macOS Apple Silicon or Intel; the verified target here is Apple Silicon.
- Python 3.12 (Python 3.14 is not the project environment).
- Node.js 20 or newer and npm.
- Optional: Ollama running locally with a model already pulled. RAGFlow does not install, update, or modify Ollama or its models.

## Install

From the project root:

```bash
python3.12 -m venv backend/.venv
backend/.venv/bin/python -m pip install --retries 5 --timeout 120 -r backend/requirements.txt
(cd frontend && npm ci)
```

If pip is repeatedly timing out on downloads and `uv` is available, the same pinned requirements can be installed with `uv pip install --python backend/.venv/bin/python -r backend/requirements.txt`.

Keep any existing `backend/.env` and local `backend/ragflow.db` in place. For a new setup, copy `backend/.env.example` to `backend/.env` and adjust values as needed. The settings page also updates runtime settings while the backend process is running.

## Run

Combined local startup:

```bash
./scripts/start.sh
```

Open <http://localhost:3000>; FastAPI documentation is at <http://localhost:8000/docs>. Stop only the services started by this script with:

```bash
./scripts/stop.sh
```

For separate terminals, start the backend with `cd backend && .venv/bin/python -m uvicorn app.main:app --reload --port 8000`, then start the frontend with `cd frontend && npm run dev`.

The script checks Python dependencies, the frontend install, and port availability; it does not terminate unrelated processes. Backend and frontend logs are written to `backend/server.log` and `frontend/next.log`.

## Demo and Ollama

The default deterministic demo mode returns matching source excerpts and clearly states that it is not LLM inference. Use **Load sample policies** in the dashboard to load two illustrative attendance examples from academic sessions 2024–2025 and 2025–2026. They are not real university rules. Asking about a 2026 session should disclose the temporal evidence gap and abstain.

To use Ollama, start it separately, select demo mode off in the chat/settings views, and configure `OLLAMA_URL` and `OLLAMA_MODEL` in `backend/.env` or Settings. If Ollama cannot be reached, the API returns a visible connection error; it does not invent a generated answer.

## Tests and checks

```bash
cd backend
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pip check
.venv/bin/python -m pytest -v
cd ../frontend
npm run build
```

## Troubleshooting

- `No matching distribution` or `nodename nor servname provided`: check DNS/network access to `pypi.org`, `files.pythonhosted.org`, and `registry.npmjs.org`, then rerun the install commands. Run Python installs through `backend/.venv/bin/python -m pip`; do not use global pip.
- `npm ci` says the lockfile is out of sync: from `frontend`, run `npm install` to reconcile `package.json` and `package-lock.json`, inspect the resulting diff, then use `npm ci`.
- Port 8000 or 3000 is occupied: identify the owning app and stop/reconfigure it yourself; RAGFlow will not kill unrelated processes.
- Ollama connection error: confirm the local Ollama service, endpoint, and model. Demo mode remains usable without Ollama.
- Startup failures: inspect `backend/server.log` and `frontend/next.log`.

## Architecture and limitations

- `backend/app/services/processing.py`: extraction and overlapping chunks.
- `backend/app/services/retrieval.py`: local bag-of-words vectors and cosine ranking. These are lexical vectors, not semantic model embeddings.
- `backend/app/services/validation.py`: lexical context screening, temporal checks, numeric conflict candidates, sentence extraction, and heuristic evidence overlap.
- `backend/app/services/generation.py`: Ollama abstraction or labelled deterministic excerpt mode.
- `backend/app/services/pipeline.py`: bounded reformulation/additional retrieval, claim checks, conflict reporting, and abstention.
- `backend/app/main.py`: FastAPI routes for health, settings, documents, upload/delete, ask, history, stats, and sample seeding.

Claim support is heuristic and is not definitive factual verification. Numeric conflict screening only flags differing numeric statements from different documents when the detected year sets match and topic terms overlap; it can miss paraphrased, non-numeric, or period-specific conflicts. Contradiction candidates cause the pipeline to withhold a verified answer. The retrieval store is SQLite-backed prototype data rather than a production vector database. No benchmark results are claimed.
