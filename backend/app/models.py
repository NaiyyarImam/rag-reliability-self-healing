from datetime import datetime, UTC
from sqlalchemy import String, Text, Integer, Float, DateTime, ForeignKey, Boolean, LargeBinary
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .db import Base

class Document(Base):
    __tablename__ = "documents"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str] = mapped_column(String, index=True)
    status: Mapped[str] = mapped_column(String, default="processed")
    chunk_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(UTC))
    chunks: Mapped[list["Chunk"]] = relationship(back_populates="document", cascade="all, delete-orphan")

class Chunk(Base):
    __tablename__ = "chunks"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    document_id: Mapped[str] = mapped_column(ForeignKey("documents.id"), index=True)
    text: Mapped[str] = mapped_column(Text)
    page: Mapped[int | None] = mapped_column(Integer, nullable=True)
    vector: Mapped[str] = mapped_column(Text)
    document: Mapped[Document] = relationship(back_populates="chunks")

class ChunkEmbedding(Base):
    """Additive CP3-B table: dense vector per chunk and embedding model.

    Kept separate from ``chunks`` so the original schema and every existing row
    stay untouched by the semantic index.
    """

    __tablename__ = "chunk_embeddings"
    chunk_id: Mapped[str] = mapped_column(
        ForeignKey("chunks.id", ondelete="CASCADE"), primary_key=True
    )
    model: Mapped[str] = mapped_column(String, primary_key=True)
    dim: Mapped[int] = mapped_column(Integer)
    vector: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(UTC))


class QueryRun(Base):
    __tablename__ = "query_runs"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    question: Mapped[str] = mapped_column(Text)
    answer: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String)
    recovery_attempts: Mapped[int] = mapped_column(Integer, default=0)
    validated: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(UTC))


class Claim(Base):
    """CP3-C: one atomic, independently verified claim of a stored answer."""

    __tablename__ = "claims"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("query_runs.id", ondelete="CASCADE"), index=True)
    ordinal: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
    source_sentence: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(String, default="factual")
    status: Mapped[str] = mapped_column(String)
    method: Mapped[str] = mapped_column(String)
    evidence_strength: Mapped[float] = mapped_column(Float, default=0.0)
    explanation: Mapped[str] = mapped_column(Text, default="")
    attributes_json: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(UTC))


class ClaimEvidence(Base):
    """CP3-C: a validated link between a claim and a retrieved chunk."""

    __tablename__ = "claim_evidence"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    claim_id: Mapped[str] = mapped_column(ForeignKey("claims.id", ondelete="CASCADE"), index=True)
    chunk_id: Mapped[str] = mapped_column(ForeignKey("chunks.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String)
    score: Mapped[float] = mapped_column(Float, default=0.0)
    rank: Mapped[int | None] = mapped_column(Integer, nullable=True)
    retrieval_method: Mapped[str | None] = mapped_column(String, nullable=True)
    reason: Mapped[str] = mapped_column(Text, default="")


class EvidenceConflict(Base):
    """CP3-C: a version-aware disagreement between two retrieved passages."""

    __tablename__ = "evidence_conflicts"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("query_runs.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String)
    is_contradiction: Mapped[bool] = mapped_column(Boolean, default=False)
    left_chunk_id: Mapped[str] = mapped_column(String)
    right_chunk_id: Mapped[str] = mapped_column(String)
    detail_json: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(UTC))


class RecoveryAttempt(Base):
    """CP3-D: one bounded, claim-specific recovery attempt and its outcome."""

    __tablename__ = "recovery_attempts"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("query_runs.id", ondelete="CASCADE"), index=True)
    claim_id: Mapped[str] = mapped_column(ForeignKey("claims.id", ondelete="CASCADE"), index=True)
    claim_text: Mapped[str] = mapped_column(Text)
    attempt_number: Mapped[int] = mapped_column(Integer)
    trigger_status: Mapped[str] = mapped_column(String)
    query: Mapped[str] = mapped_column(Text)
    query_strategy: Mapped[str] = mapped_column(String, default="")
    retrieval_mode: Mapped[str] = mapped_column(String, default="")
    retrieved_json: Mapped[str] = mapped_column(Text, default="[]")
    added_chunk_ids_json: Mapped[str] = mapped_column(Text, default="[]")
    before_json: Mapped[str] = mapped_column(Text, default="{}")
    after_json: Mapped[str] = mapped_column(Text, default="{}")
    before_status: Mapped[str] = mapped_column(String, default="")
    after_status: Mapped[str] = mapped_column(String, default="")
    before_strength: Mapped[float] = mapped_column(Float, default=0.0)
    after_strength: Mapped[float] = mapped_column(Float, default=0.0)
    recovered: Mapped[bool] = mapped_column(Boolean, default=False)
    decision: Mapped[str] = mapped_column(String, default="")
    duration_ms: Mapped[float] = mapped_column(Float, default=0.0)
    failure_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    budget_json: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(UTC))


class RunDecision(Base):
    """CP3-D: the final explainable decision for a stored run."""

    __tablename__ = "run_decisions"
    run_id: Mapped[str] = mapped_column(
        ForeignKey("query_runs.id", ondelete="CASCADE"), primary_key=True
    )
    decision: Mapped[str] = mapped_column(String)
    reason: Mapped[str] = mapped_column(Text)
    claim_outcomes_json: Mapped[str] = mapped_column(Text, default="[]")
    budget_json: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(UTC))
