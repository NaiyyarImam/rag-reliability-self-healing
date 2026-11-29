"""Additive, idempotent database migration with a verified backup.

The CP3-B schema change only adds the ``chunk_embeddings`` table and its index.
It never rewrites ``documents``, ``chunks`` or ``query_runs``. Before the first
change the SQLite file is copied, and the copy is verified (integrity check plus
matching row counts) so a failed migration can be rolled back by hand.
"""

from __future__ import annotations

import os
import shutil
import sqlite3
from datetime import datetime, UTC
from pathlib import Path

from sqlalchemy import text

SCHEMA_VERSION = 1

LAST_REPORT: dict | None = None

DDL = (
    """
    CREATE TABLE IF NOT EXISTS chunk_embeddings (
        chunk_id VARCHAR NOT NULL REFERENCES chunks(id),
        model VARCHAR NOT NULL,
        dim INTEGER NOT NULL,
        vector BLOB NOT NULL,
        created_at DATETIME NOT NULL,
        PRIMARY KEY (chunk_id, model)
    )
    """,
    "CREATE INDEX IF NOT EXISTS ix_chunk_embeddings_model ON chunk_embeddings (model)",
)

DATA_TABLES = ("documents", "chunks", "query_runs")


def sqlite_path(engine) -> Path | None:
    if engine.url.get_backend_name() != "sqlite":
        return None
    database = engine.url.database
    if not database or database == ":memory:":
        return None
    return Path(database).resolve()


def backup_directory() -> Path:
    configured = os.environ.get("RAGFLOW_BACKUP_DIR")
    if configured:
        return Path(configured)
    return Path(__file__).resolve().parents[2] / "backups"


def table_counts(path: Path) -> dict:
    if not path.exists():
        return {}
    connection = sqlite3.connect(path)
    try:
        names = [
            row[0]
            for row in connection.execute(
                "select name from sqlite_master where type='table' order by name"
            )
        ]
        counts = {}
        for name in names:
            if name.startswith("sqlite_"):
                continue
            try:
                counts[name] = connection.execute(f'select count(*) from "{name}"').fetchone()[0]
            except sqlite3.Error:
                counts[name] = -1
        return counts
    finally:
        connection.close()


def integrity_check(path: Path) -> str:
    connection = sqlite3.connect(path)
    try:
        return connection.execute("pragma integrity_check").fetchone()[0]
    finally:
        connection.close()


def schema_version(engine) -> int:
    with engine.connect() as connection:
        return int(connection.exec_driver_sql("PRAGMA user_version").scalar() or 0)


def _backup(engine, counts_before: dict) -> dict | None:
    source = sqlite_path(engine)
    if source is None or not source.exists():
        return None
    directory = backup_directory()
    directory.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    target = directory / f"ragflow-{stamp}.db"
    shutil.copy2(source, target)
    backup_counts = table_counts(target)
    integrity = integrity_check(target)
    shared = {name: counts_before.get(name) for name in DATA_TABLES}
    verified = (
        integrity == "ok"
        and all(backup_counts.get(name) == value for name, value in shared.items())
    )
    return {
        "path": str(target),
        "bytes": target.stat().st_size,
        "integrity": integrity,
        "row_counts": {name: backup_counts.get(name) for name in DATA_TABLES},
        "verified": verified,
    }


def run_migrations(engine) -> dict:
    """Apply pending additive migrations once; safe to call on every startup."""
    global LAST_REPORT
    before_version = schema_version(engine)
    path = sqlite_path(engine)
    counts_before = table_counts(path) if path else {}
    has_table = False
    if path:
        connection = sqlite3.connect(path)
        try:
            has_table = bool(
                connection.execute(
                    "select 1 from sqlite_master where type='table' and name='chunk_embeddings'"
                ).fetchone()
            )
        finally:
            connection.close()

    if before_version >= SCHEMA_VERSION and has_table:
        LAST_REPORT = {
            "already_current": True,
            "schema_version_before": before_version,
            "schema_version_after": before_version,
            "backup": None,
            "counts_before": counts_before,
            "counts_after": counts_before,
            "applied": [],
            "verified": True,
        }
        return LAST_REPORT

    backup = _backup(engine, counts_before)
    with engine.begin() as connection:
        for statement in DDL:
            connection.execute(text(statement))
        connection.exec_driver_sql(f"PRAGMA user_version = {SCHEMA_VERSION}")

    counts_after = table_counts(path) if path else {}
    integrity = integrity_check(path) if path else "ok"
    preserved = all(counts_after.get(name) == counts_before.get(name) for name in DATA_TABLES)
    LAST_REPORT = {
        "already_current": False,
        "schema_version_before": before_version,
        "schema_version_after": SCHEMA_VERSION,
        "backup": backup,
        "counts_before": counts_before,
        "counts_after": counts_after,
        "applied": ["chunk_embeddings", "ix_chunk_embeddings_model"],
        "integrity": integrity,
        "data_preserved": preserved,
        "verified": bool(integrity == "ok" and preserved and (backup is None or backup["verified"])),
    }
    return LAST_REPORT


def database_info(engine) -> dict:
    path = sqlite_path(engine)
    counts = table_counts(path) if path else {}
    return {
        "engine": engine.url.get_backend_name(),
        "path": str(path) if path else None,
        "size_bytes": path.stat().st_size if path and path.exists() else None,
        "schema_version": schema_version(engine),
        "row_counts": counts,
        "integrity": integrity_check(path) if path and path.exists() else "n/a",
        "migration": LAST_REPORT,
        "backup_directory": str(backup_directory()),
    }
