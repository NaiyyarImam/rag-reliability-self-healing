"""Regression tests for UI-saved runtime settings and upload validation."""

import json
import os
import tempfile
from pathlib import Path

import pytest

from app.config import settings
from app.services import runtime_settings


@pytest.fixture()
def isolated_settings_file(monkeypatch):
    directory = Path(tempfile.mkdtemp(prefix="ragflow-runtime-"))
    target = directory / "settings.json"
    monkeypatch.setenv("RAGFLOW_RUNTIME_SETTINGS", str(target))
    yield target
    for field in runtime_settings.PERSISTED_FIELDS:
        setattr(settings, field, runtime_settings._STARTUP_VALUES[field])


def test_saved_overrides_are_persisted_to_a_file_and_reapplied(isolated_settings_file):
    runtime_settings.apply(
        {
            "ollama_model": "hermes3-fast:latest",
            "top_k": 9,
            "similarity_threshold": 0.21,
            "max_recovery_attempts": 3,
        }
    )
    runtime_settings.save()

    stored = json.loads(isolated_settings_file.read_text())
    assert stored["ollama_model"] == "hermes3-fast:latest"
    assert stored["top_k"] == 9

    # Simulate a process restart: values change in memory, then load from disk.
    settings.ollama_model = "reset-in-memory"
    settings.top_k = 1
    applied = runtime_settings.apply()

    assert applied["ollama_model"] == "hermes3-fast:latest"
    assert settings.top_k == 9
    assert settings.max_recovery_attempts == 3
    assert settings.similarity_threshold == 0.21


def test_invalid_persisted_values_are_ignored(isolated_settings_file):
    isolated_settings_file.write_text(
        json.dumps(
            {
                "top_k": 0,
                "similarity_threshold": 5,
                "max_recovery_attempts": -2,
                "ollama_model": "",
                "unexpected_field": "ignored",
            }
        )
    )

    applied = runtime_settings.apply()

    assert applied == {}
    assert "unexpected_field" not in applied


def test_corrupt_settings_file_falls_back_to_deployment_values(isolated_settings_file):
    isolated_settings_file.write_text("{not valid json")
    assert runtime_settings.load() == {}
    assert runtime_settings.apply() == {}


def test_clear_restores_startup_values_and_removes_the_file(isolated_settings_file):
    runtime_settings.apply({"top_k": 12})
    runtime_settings.save()
    assert isolated_settings_file.exists()

    restored = runtime_settings.clear()

    assert not isolated_settings_file.exists()
    assert restored["top_k"] == runtime_settings._STARTUP_VALUES["top_k"]
    assert settings.top_k == runtime_settings._STARTUP_VALUES["top_k"]


def test_settings_endpoint_persists_and_reports_overrides(isolated_settings_file):
    from fastapi.testclient import TestClient
    from app.main import app

    client = TestClient(app)
    original = client.get("/api/settings").json()
    payload = {
        "ollama_url": original["ollama_url"],
        "ollama_model": original["ollama_model"],
        "embedding_model": original["embedding_model"],
        "top_k": 7,
        "similarity_threshold": 0.12,
        "max_recovery_attempts": 1,
    }
    try:
        saved = client.put("/api/settings", json=payload)
        assert saved.status_code == 200
        assert saved.json()["top_k"] == 7 and saved.json()["persisted"] is True
        assert isolated_settings_file.exists()
        assert client.get("/api/settings").json()["overridden_fields"]
    finally:
        reset = client.post("/api/settings/reset")
        assert reset.status_code == 200
        assert reset.json()["persisted"] is False


def test_upload_rejects_unsupported_file_type():
    from fastapi.testclient import TestClient
    from app.main import app

    response = TestClient(app).post(
        "/api/documents", files=[("files", ("malware.exe", b"binary", "application/octet-stream"))]
    )
    assert response.status_code == 400
    assert "Unsupported file type" in response.text
