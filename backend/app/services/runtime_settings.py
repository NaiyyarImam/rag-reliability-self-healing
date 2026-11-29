"""Persisted runtime overrides for settings changed from the UI.

Values saved here take precedence over ``.env``/defaults for the running
config object and are re-applied on the next startup. ``backend/.env`` is
never written or modified: it stays the deployment-level source of truth and
this file only records explicit user overrides made in the Settings page.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from ..config import settings

# Only these fields may be persisted from the UI. Anything else in the file is
# ignored rather than blindly applied to the settings object.
PERSISTED_FIELDS: tuple[str, ...] = (
    "ollama_url",
    "ollama_model",
    "embedding_model",
    "top_k",
    "similarity_threshold",
    "max_recovery_attempts",
    "max_recovery_additional_chunks",
    "max_recovery_seconds",
    "min_evidence_threshold",
    "recovery_retrieval_mode",
    "retrieval_mode",
    "hybrid_weight_lexical",
    "hybrid_weight_bm25",
    "hybrid_weight_semantic",
    "rerank_candidates",
    "rerank_enabled",
)

RETRIEVAL_MODES = ("lexical", "bm25", "semantic", "hybrid", "hybrid_rerank")

# Snapshot of the values the process started with (.env + code defaults), so a
# reset can return to deployment configuration instead of guessing.
_STARTUP_VALUES = {field: getattr(settings, field) for field in PERSISTED_FIELDS}


def runtime_settings_path() -> Path:
    configured = os.environ.get("RAGFLOW_RUNTIME_SETTINGS") or settings.runtime_settings_path
    return Path(configured)


def _clean(data: dict) -> dict:
    """Keep known fields whose values are well formed and in range."""
    clean: dict = {}
    if isinstance(data.get("ollama_url"), str) and data["ollama_url"].strip():
        clean["ollama_url"] = data["ollama_url"].strip()
    if isinstance(data.get("ollama_model"), str) and data["ollama_model"].strip():
        clean["ollama_model"] = data["ollama_model"].strip()
    if isinstance(data.get("embedding_model"), str) and data["embedding_model"].strip():
        clean["embedding_model"] = data["embedding_model"].strip()
    if isinstance(data.get("top_k"), int) and not isinstance(data.get("top_k"), bool) and 1 <= data["top_k"] <= 50:
        clean["top_k"] = data["top_k"]
    if isinstance(data.get("similarity_threshold"), (int, float)) and not isinstance(data.get("similarity_threshold"), bool):
        threshold = float(data["similarity_threshold"])
        if 0.0 <= threshold <= 1.0:
            clean["similarity_threshold"] = threshold
    if isinstance(data.get("max_recovery_attempts"), int) and not isinstance(data.get("max_recovery_attempts"), bool):
        if 0 <= data["max_recovery_attempts"] <= 10:
            clean["max_recovery_attempts"] = data["max_recovery_attempts"]
    if isinstance(data.get("max_recovery_additional_chunks"), int) and not isinstance(
        data.get("max_recovery_additional_chunks"), bool
    ):
        if 0 <= data["max_recovery_additional_chunks"] <= 50:
            clean["max_recovery_additional_chunks"] = data["max_recovery_additional_chunks"]
    if isinstance(data.get("max_recovery_seconds"), (int, float)) and not isinstance(
        data.get("max_recovery_seconds"), bool
    ):
        if 0.1 <= float(data["max_recovery_seconds"]) <= 120:
            clean["max_recovery_seconds"] = float(data["max_recovery_seconds"])
    if isinstance(data.get("min_evidence_threshold"), (int, float)) and not isinstance(
        data.get("min_evidence_threshold"), bool
    ):
        if 0.0 <= float(data["min_evidence_threshold"]) <= 1.0:
            clean["min_evidence_threshold"] = float(data["min_evidence_threshold"])
    if isinstance(data.get("retrieval_mode"), str) and data["retrieval_mode"] in RETRIEVAL_MODES:
        clean["retrieval_mode"] = data["retrieval_mode"]
    if isinstance(data.get("recovery_retrieval_mode"), str) and data["recovery_retrieval_mode"] in RETRIEVAL_MODES:
        clean["recovery_retrieval_mode"] = data["recovery_retrieval_mode"]
    for field in ("hybrid_weight_lexical", "hybrid_weight_bm25", "hybrid_weight_semantic"):
        value = data.get(field)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            if 0.0 <= float(value) <= 10.0:
                clean[field] = float(value)
    if isinstance(data.get("rerank_candidates"), int) and not isinstance(data.get("rerank_candidates"), bool):
        if 5 <= data["rerank_candidates"] <= 50:
            clean["rerank_candidates"] = data["rerank_candidates"]
    if isinstance(data.get("rerank_enabled"), bool):
        clean["rerank_enabled"] = data["rerank_enabled"]
    return clean


def load() -> dict:
    """Read persisted overrides. A missing or corrupt file means 'no overrides'."""
    path = runtime_settings_path()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return _clean(raw) if isinstance(raw, dict) else {}


def apply(overrides: dict | None = None) -> dict:
    """Apply overrides to the live settings object and return what was applied."""
    values = _clean(overrides) if overrides is not None else load()
    for field, value in values.items():
        setattr(settings, field, value)
    return values


def save() -> dict:
    """Persist the current effective values atomically."""
    payload = {field: getattr(settings, field) for field in PERSISTED_FIELDS}
    path = runtime_settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)
    return payload


def clear() -> dict:
    """Remove persisted overrides and restore the values the process started with."""
    path = runtime_settings_path()
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    for field, value in _STARTUP_VALUES.items():
        setattr(settings, field, value)
    return {field: getattr(settings, field) for field in PERSISTED_FIELDS}
