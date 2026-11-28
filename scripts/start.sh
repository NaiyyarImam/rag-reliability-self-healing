#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN_DIR="$ROOT/.ragflow-run"
BACKEND_PID="$RUN_DIR/backend.pid"
FRONTEND_PID="$RUN_DIR/frontend.pid"
mkdir -p "$RUN_DIR"

fail() { echo "RAGFlow startup failed: $*" >&2; exit 1; }
port_busy() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1; }
wait_http() {
  local url="$1" label="$2" i
  for i in $(seq 1 30); do
    if curl --fail --silent "$url" >/dev/null; then return 0; fi
    sleep 1
  done
  echo "$label did not become ready; check its log." >&2
  return 1
}
stop_started() {
  for pidfile in "$FRONTEND_PID" "$BACKEND_PID"; do
    if [[ -f "$pidfile" ]]; then
      pid="$(cat "$pidfile")"
      kill "$pid" 2>/dev/null || true
      rm -f "$pidfile"
    fi
  done
}

[[ -x "$ROOT/backend/.venv/bin/python" ]] || fail "backend/.venv is missing; create it with python3.12 -m venv backend/.venv."
[[ "$($ROOT/backend/.venv/bin/python --version)" == *"3.12."* ]] || fail "backend/.venv must use Python 3.12."
"$ROOT/backend/.venv/bin/python" -c 'import fastapi, uvicorn, sqlalchemy, pydantic_settings, multipart, pypdf, docx, httpx' || fail "backend dependencies are incomplete; run backend/.venv/bin/python -m pip install -r backend/requirements.txt."
[[ -x "$ROOT/frontend/node_modules/.bin/next" ]] || fail "frontend dependencies are missing; run npm ci in frontend/."
[[ -f "$ROOT/frontend/package-lock.json" ]] || fail "frontend/package-lock.json is missing; run npm install in frontend/."
command -v lsof >/dev/null 2>&1 || fail "lsof is required to check whether service ports are occupied."
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || fail "Node.js 20 or newer is required."

if curl --fail --silent http://127.0.0.1:8000/api/health >/dev/null; then
  echo "Backend already running at http://localhost:8000"
elif port_busy 8000; then fail "port 8000 is occupied by another process; stop or reconfigure it first."
else
  (cd "$ROOT/backend" && exec nohup .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000) >"$ROOT/backend/server.log" 2>&1 </dev/null &
  echo $! >"$BACKEND_PID"
  if ! wait_http http://127.0.0.1:8000/api/health "Backend"; then stop_started; fail "backend startup failed."; fi
  echo "Backend started at http://localhost:8000"
fi

if curl --fail --silent http://127.0.0.1:3000 >/dev/null; then
  echo "Frontend already running at http://localhost:3000"
elif port_busy 3000; then stop_started; fail "port 3000 is occupied by another process; stop or reconfigure it first."
else
  (cd "$ROOT/frontend" && exec nohup ./node_modules/.bin/next dev --hostname 127.0.0.1 --port 3000) >"$ROOT/frontend/next.log" 2>&1 </dev/null &
  echo $! >"$FRONTEND_PID"
  if ! wait_http http://127.0.0.1:3000 "Frontend"; then stop_started; fail "frontend startup failed."; fi
  echo "Frontend started at http://localhost:3000"
fi
echo "API docs: http://localhost:8000/docs"
echo "Run ./scripts/stop.sh to stop services started by this script."
