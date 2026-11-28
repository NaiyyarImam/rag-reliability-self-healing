#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN_DIR="$ROOT/.ragflow-run"
for service in frontend backend; do
  pidfile="$RUN_DIR/$service.pid"
  [[ -f "$pidfile" ]] || continue
  pid="$(cat "$pidfile")"
  if kill -0 "$pid" 2>/dev/null; then
    command="$(ps -p "$pid" -o command= 2>/dev/null || true)"
    case "$service:$command" in
      backend:*"uvicorn app.main:app"*|frontend:*"next dev"*)
        kill -TERM "$pid"
        echo "Stopped RAGFlow $service (PID $pid)."
        ;;
      *) echo "Leaving PID $pid untouched; it no longer matches the recorded RAGFlow $service command." >&2 ;;
    esac
  fi
  rm -f "$pidfile"
done
rmdir "$RUN_DIR" 2>/dev/null || true
