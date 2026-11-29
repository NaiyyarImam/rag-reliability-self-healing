import json
import uuid
from datetime import datetime, UTC
from pathlib import Path

import httpx
from fastapi import FastAPI, Depends, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session
from .db import Base, engine, get_db
from .models import (
    Document, Chunk, QueryRun, ChunkEmbedding, Claim, ClaimEvidence, EvidenceConflict,
    RecoveryAttempt, RunDecision,
)
from .services.processing import extract_text, chunk_pages
from .services.retrieval import embed
from .services.pipeline import ask
from .services.generation import OllamaUnavailable
from .services import runtime_settings
from .services import comparison, migration, rerank, semantic
from .config import settings

# Internal marker for claims retained only to keep a recovery attempt's claim
# reference valid after live regeneration replaced the answer's claim set.
ATTEMPT_SNAPSHOT_KIND="recovery_attempt_snapshot"

# Additive schema migration (backup verified) runs before metadata creation so
# the first backup captures the pre-CP3-B database exactly.
migration.run_migrations(engine)
Base.metadata.create_all(bind=engine)
# UI-saved overrides outlive the process; .env remains untouched.
runtime_settings.apply()
app=FastAPI(title="RAGFlow",version="0.1.0",description="Evidence-focused RAG prototype. Demo mode uses deterministic lexical retrieval; it is not an LLM.")
app.add_middleware(CORSMiddleware,allow_origins=["http://localhost:3000","http://127.0.0.1:3000"],allow_methods=["*"],allow_headers=["*"])

ALLOWED_SUFFIXES={".pdf",".txt",".docx"}
MAX_UPLOAD_BYTES=20*1024*1024

class AskRequest(BaseModel):
    question: str
    demo_mode: bool = True
    top_k: int | None = None

class CompareRequest(BaseModel):
    query: str
    top_k: int = 5
    methods: list[str] | None = None

class BackfillRequest(BaseModel):
    batch_size: int = 64

class SettingsUpdate(BaseModel):
    ollama_url: str
    ollama_model: str
    embedding_model: str
    top_k: int
    similarity_threshold: float
    max_recovery_attempts: int
    # CP3-D recovery limits are optional for compatibility with older clients.
    max_recovery_additional_chunks: int | None = None
    max_recovery_seconds: float | None = None
    min_evidence_threshold: float | None = None
    recovery_retrieval_mode: str | None = None
    # CP3-B fields are optional so older clients keep working; omitted values
    # leave the active configuration untouched.
    retrieval_mode: str | None = None
    hybrid_weight_lexical: float | None = None
    hybrid_weight_bm25: float | None = None
    hybrid_weight_semantic: float | None = None
    rerank_candidates: int | None = None
    rerank_enabled: bool | None = None

def current_settings() -> dict:
    return {"ollama_url":settings.ollama_url,"ollama_model":settings.ollama_model,"embedding_model":settings.embedding_model,"top_k":settings.top_k,"similarity_threshold":settings.similarity_threshold,"max_recovery_attempts":settings.max_recovery_attempts,"max_recovery_additional_chunks":settings.max_recovery_additional_chunks,"max_recovery_seconds":settings.max_recovery_seconds,"min_evidence_threshold":settings.min_evidence_threshold,"recovery_retrieval_mode":settings.recovery_retrieval_mode,"retrieval_mode":settings.retrieval_mode,"hybrid_weight_lexical":settings.hybrid_weight_lexical,"hybrid_weight_bm25":settings.hybrid_weight_bm25,"hybrid_weight_semantic":settings.hybrid_weight_semantic,"rerank_candidates":settings.rerank_candidates,"rerank_enabled":settings.rerank_enabled,"semantic_model":semantic.MODEL_NAME,"rerank_model":rerank.MODEL_NAME}

@app.get("/api/health")
def health(): return {"status":"ok","mode":"deterministic demo available","model":settings.ollama_model}

@app.get("/api/settings")
def get_settings():
    return {**current_settings(),"runtime_settings_file":str(runtime_settings.runtime_settings_path()),"overridden_fields":sorted(runtime_settings.load())}

@app.put("/api/settings")
def update_settings(body:SettingsUpdate):
    if body.top_k < 1 or body.max_recovery_attempts < 0 or not 0 <= body.similarity_threshold <= 1:
        raise HTTPException(400,"top_k must be positive, recovery attempts non-negative, and threshold between 0 and 1")
    if not body.ollama_url.strip() or not body.ollama_model.strip():
        raise HTTPException(400,"Ollama endpoint and model name are required")
    if body.retrieval_mode is not None and body.retrieval_mode not in runtime_settings.RETRIEVAL_MODES:
        raise HTTPException(400,f"retrieval_mode must be one of {', '.join(runtime_settings.RETRIEVAL_MODES)}")
    if body.recovery_retrieval_mode is not None and body.recovery_retrieval_mode not in runtime_settings.RETRIEVAL_MODES:
        raise HTTPException(400,f"recovery_retrieval_mode must be one of {', '.join(runtime_settings.RETRIEVAL_MODES)}")
    if body.max_recovery_additional_chunks is not None and not 0 <= body.max_recovery_additional_chunks <= 50:
        raise HTTPException(400,"max_recovery_additional_chunks must be between 0 and 50")
    if body.max_recovery_seconds is not None and not 0.1 <= body.max_recovery_seconds <= 120:
        raise HTTPException(400,"max_recovery_seconds must be between 0.1 and 120")
    if body.min_evidence_threshold is not None and not 0 <= body.min_evidence_threshold <= 1:
        raise HTTPException(400,"min_evidence_threshold must be between 0 and 1")
    for field in ("hybrid_weight_lexical","hybrid_weight_bm25","hybrid_weight_semantic"):
        value = getattr(body, field)
        if value is not None and not 0 <= value <= 10:
            raise HTTPException(400,f"{field} must be between 0 and 10")
    if body.rerank_candidates is not None and not 5 <= body.rerank_candidates <= 50:
        raise HTTPException(400,"rerank_candidates must be between 5 and 50")
    runtime_settings.apply(body.model_dump())
    runtime_settings.save()
    return {**current_settings(),"persisted":True,"runtime_settings_file":str(runtime_settings.runtime_settings_path())}

@app.post("/api/settings/reset")
def reset_settings():
    runtime_settings.clear()
    return {**current_settings(),"persisted":False,"note":"Persisted UI overrides removed; deployment values from .env are active."}

@app.get("/api/ollama/status")
def ollama_status():
    """Live reachability and model-availability check for the configured endpoint."""
    models:list[str]=[]; reachable=False; error=None
    try:
        response=httpx.get(f"{settings.ollama_url.rstrip('/')}/api/tags",timeout=4)
        response.raise_for_status()
        models=sorted(item.get("name","") for item in response.json().get("models",[]) if item.get("name"))
        reachable=True
    except Exception as exc: error=f"{type(exc).__name__}: {exc}"
    return {"reachable":reachable,"models":models,"configured_model":settings.ollama_model,
            "model_available":settings.ollama_model in models,"error":error,
            "checked_at":datetime.now(UTC).isoformat()}

@app.get("/api/documents")
def list_documents(db:Session=Depends(get_db)):
    return [{"id":d.id,"name":d.name,"status":d.status,"chunk_count":d.chunk_count,"created_at":d.created_at.isoformat()} for d in db.query(Document).order_by(Document.created_at.desc()).all()]

@app.get("/api/documents/{document_id}")
def get_document(document_id:str,db:Session=Depends(get_db)):
    """Read-only document detail for the knowledge explorer.

    Chunks have no explicit ordinal column yet, so page order is preserved and
    rows within one page keep the order they were written in.
    """
    doc=db.get(Document,document_id)
    if not doc: raise HTTPException(404,"Document not found")
    rows=sorted(db.query(Chunk).filter(Chunk.document_id==document_id).all(), key=lambda c:(c.page is None, c.page or 0))
    return {"id":doc.id,"name":doc.name,"status":doc.status,"chunk_count":doc.chunk_count,
            "created_at":doc.created_at.isoformat(),
            "chunks":[{"id":c.id,"page":c.page,"position":i+1,"characters":len(c.text),"text":c.text} for i,c in enumerate(rows)]}

@app.post("/api/documents")
async def upload_documents(files:list[UploadFile]=File(...),db:Session=Depends(get_db)):
    if not files: raise HTTPException(400,"Select at least one file to upload")
    created=[]
    for file in files:
        name=file.filename or "upload.txt"
        suffix=Path(name).suffix.lower()
        if suffix not in ALLOWED_SUFFIXES: raise HTTPException(400,f"Unsupported file type for {name}. Allowed: PDF, TXT, DOCX.")
        content=await file.read()
        if not content: raise HTTPException(400,f"{name} is empty")
        if len(content) > MAX_UPLOAD_BYTES: raise HTTPException(400,f"{name} exceeds the 20 MB upload limit")
        try: pages=extract_text(name,content)
        except Exception as exc: raise HTTPException(400,str(exc))
        did=str(uuid.uuid4()); doc=Document(id=did,name=name,status="processed",chunk_count=0)
        for page,text in chunk_pages(pages):
            db.add(Chunk(id=str(uuid.uuid4()),document_id=did,text=text,page=page,vector=str(embed(text))))
            doc.chunk_count+=1
        db.add(doc); created.append(doc)
    db.commit()
    return [{"id":d.id,"name":d.name,"status":d.status,"chunk_count":d.chunk_count} for d in created]

@app.delete("/api/documents/{document_id}")
def delete_document(document_id:str,db:Session=Depends(get_db)):
    doc=db.get(Document,document_id)
    if not doc: raise HTTPException(404,"Document not found")
    chunk_ids=[row[0] for row in db.query(Chunk.id).filter(Chunk.document_id==document_id).all()]
    if chunk_ids:
        db.query(ChunkEmbedding).filter(ChunkEmbedding.chunk_id.in_(chunk_ids)).delete(synchronize_session=False)
        db.query(ClaimEvidence).filter(ClaimEvidence.chunk_id.in_(chunk_ids)).delete(synchronize_session=False)
        db.query(EvidenceConflict).filter(EvidenceConflict.left_chunk_id.in_(chunk_ids)).delete(synchronize_session=False)
        db.query(EvidenceConflict).filter(EvidenceConflict.right_chunk_id.in_(chunk_ids)).delete(synchronize_session=False)
    db.delete(doc); db.commit(); return {"deleted":document_id}

def persist_verification(db:Session, result:dict) -> None:
    """Store the run's claims, validated evidence links and conflicts.

    Every link is checked against the chunks that were actually retrieved; a
    claim can never persist an invented citation.
    """
    retrieved={c['chunk_id'] for c in result['chunks']}
    for claim in result['claims']:
        db.add(Claim(id=claim['id'],run_id=result['id'],ordinal=claim['index'],text=claim['text'],
                     source_sentence=claim['source_sentence'],kind=claim.get('kind','factual'),
                     status=claim['status'],method=claim['method'],evidence_strength=claim['evidence_strength'],
                     explanation=claim['explanation'],attributes_json=json.dumps(claim.get('attributes',{}))))
        for role,key in (("supporting","supporting_evidence"),("contradicting","contradicting_evidence")):
            for row in claim.get(key,[]):
                if row['chunk_id'] not in retrieved: continue
                db.add(ClaimEvidence(id=str(uuid.uuid4()),claim_id=claim['id'],chunk_id=row['chunk_id'],role=role,
                                     score=row.get('score',0.0),rank=row.get('rank'),
                                     retrieval_method=row.get('retrieval_method'),reason=row.get('reason','')))
    for conflict in result.get('evidence_conflicts',[]):
        db.add(EvidenceConflict(id=str(uuid.uuid4()),run_id=result['id'],kind=conflict['kind'],
                                is_contradiction=conflict['is_contradiction'],
                                left_chunk_id=conflict['left']['chunk_id'],right_chunk_id=conflict['right']['chunk_id'],
                                detail_json=json.dumps(conflict)))


def persist_recovery(db:Session, result:dict) -> None:
    """Store every bounded attempt and the final explainable decision.

    Recovery rows reference persisted claim ids. Complete before/after claim
    snapshots, retrieved candidate metadata and the budget snapshot are kept as
    JSON so the monitor never reconstructs an event from current data. When a
    live regeneration replaces the answer's claim set, the attempted claim is
    persisted as an internal audit snapshot so the attempt never points at a
    deleted id. Snapshot claims are excluded from verification views and stats.
    """
    for event in result.get('recovery_events',[]):
        if not event.get('claim_id'):
            continue
        if db.get(Claim, event['claim_id']) is None:
            before = event.get('before') or {}
            db.add(Claim(
                id=event['claim_id'], run_id=result['id'],
                ordinal=before.get('index', 0), text=event.get('claim_text', ''),
                source_sentence=before.get('source_sentence', event.get('claim_text', '')),
                kind=ATTEMPT_SNAPSHOT_KIND, status=event.get('before_status', ''),
                method=before.get('method', 'rule_based_evidence_v1'),
                evidence_strength=event.get('before_strength', 0.0),
                explanation=before.get('explanation', ''),
                attributes_json=json.dumps(before.get('attributes', {})),
            ))
        db.add(RecoveryAttempt(
            id=str(uuid.uuid4()),run_id=result['id'],claim_id=event['claim_id'],
            claim_text=event.get('claim_text',''),attempt_number=event['attempt_number'],
            trigger_status=event.get('trigger_status',''),query=event['query'],
            query_strategy=event.get('query_strategy',''),retrieval_mode=event.get('retrieval_mode',''),
            retrieved_json=json.dumps(event.get('retrieved',[])),
            added_chunk_ids_json=json.dumps(event.get('added_chunk_ids',[])),
            before_json=json.dumps(event.get('before',{})),after_json=json.dumps(event.get('after',{})),
            before_status=event.get('before_status',''),after_status=event.get('after_status',''),
            before_strength=event.get('before_strength',0.0),after_strength=event.get('after_strength',0.0),
            recovered=bool(event.get('recovered')),decision=event.get('decision',''),
            duration_ms=event.get('duration_ms',0.0),failure_reason=event.get('failure_reason'),
            budget_json=json.dumps(event.get('budget',{})),
        ))
    decision=result.get('final_decision')
    if decision:
        db.add(RunDecision(
            run_id=result['id'],decision=decision.get('decision','ABSTAIN'),
            reason=decision.get('reason',''),
            claim_outcomes_json=json.dumps(decision.get('claim_outcomes',[])),
            budget_json=json.dumps(decision.get('budget',{})),
        ))


def stored_recovery(run:QueryRun,db:Session) -> dict:
    verification=stored_verification(run,db)
    attempts=[]
    for row in db.query(RecoveryAttempt).filter(RecoveryAttempt.run_id==run.id).order_by(RecoveryAttempt.attempt_number,RecoveryAttempt.created_at).all():
        attempts.append({
            "id":row.id,"claim_id":row.claim_id,"claim_text":row.claim_text,
            "attempt_number":row.attempt_number,"trigger_status":row.trigger_status,
            "query":row.query,"query_strategy":row.query_strategy,"retrieval_mode":row.retrieval_mode,
            "retrieved":json.loads(row.retrieved_json or '[]'),
            "added_chunk_ids":json.loads(row.added_chunk_ids_json or '[]'),
            "before":json.loads(row.before_json or '{}'),"after":json.loads(row.after_json or '{}'),
            "before_status":row.before_status,"after_status":row.after_status,
            "before_strength":row.before_strength,"after_strength":row.after_strength,
            "recovered":row.recovered,"decision":row.decision,"duration_ms":row.duration_ms,
            "failure_reason":row.failure_reason,"budget":json.loads(row.budget_json or '{}'),
            "created_at":row.created_at.isoformat(),
        })
    decision_row=db.get(RunDecision,run.id)
    decision={
        "decision":decision_row.decision,"reason":decision_row.reason,
        "claim_outcomes":json.loads(decision_row.claim_outcomes_json or '[]'),
        "budget":json.loads(decision_row.budget_json or '{}'),
        "created_at":decision_row.created_at.isoformat(),
    } if decision_row else None
    return {"run":verification['run'],"attempts":attempts,"decision":decision,
            "claims":verification['claims'],"summary":verification['summary']}


def stored_verification(run:QueryRun,db:Session) -> dict:
    rows=db.query(Claim).filter(Claim.run_id==run.id, Claim.kind!=ATTEMPT_SNAPSHOT_KIND).order_by(Claim.ordinal).all()
    links=db.query(ClaimEvidence).filter(ClaimEvidence.claim_id.in_([c.id for c in rows] or [''])).all()
    chunks={c.id:c for c in db.query(Chunk).filter(Chunk.id.in_([l.chunk_id for l in links] or [''])).all()}
    documents={d.id:d.name for d in db.query(Document).all()}
    claims=[]
    for claim in rows:
        evidence={}
        for link in links:
            if link.claim_id!=claim.id: continue
            chunk=chunks.get(link.chunk_id)
            if not chunk: continue
            item={"chunk_id":chunk.id,"document_id":chunk.document_id,"document_name":documents.get(chunk.document_id,''),
                  "page":chunk.page,"text":chunk.text,"score":link.score,"rank":link.rank,
                  "retrieval_method":link.retrieval_method,"reason":link.reason}
            evidence.setdefault("supporting_evidence" if link.role=="supporting" else "contradicting_evidence",[]).append(item)
        claims.append({"id":claim.id,"index":claim.ordinal,"text":claim.text,"source_sentence":claim.source_sentence,
                       "kind":claim.kind,"status":claim.status,"method":claim.method,
                       "evidence_strength":claim.evidence_strength,"explanation":claim.explanation,
                       "attributes":json.loads(claim.attributes_json or '{}'),
                       "supporting_evidence":evidence.get("supporting_evidence",[]),
                       "contradicting_evidence":evidence.get("contradicting_evidence",[])})
    conflicts=[json.loads(c.detail_json) for c in db.query(EvidenceConflict).filter(EvidenceConflict.run_id==run.id).all()]
    total=len(claims)
    return {"run":{"id":run.id,"question":run.question,"answer":run.answer,"status":run.status,
                    "validated":run.validated,"created_at":run.created_at.isoformat(),"recovery_attempts":run.recovery_attempts},
            "claims":claims,"evidence_conflicts":conflicts,
            "summary":{"total_claims":total,
                       "supported":sum(c['status']=='SUPPORTED' for c in claims),
                       "contradicted":sum(c['status']=='CONTRADICTED' for c in claims),
                       "insufficient":sum(c['status']=='INSUFFICIENT' for c in claims),
                       "evidence_coverage":round(sum(1 for c in claims if c['supporting_evidence'] or c['contradicting_evidence'])/total,3) if total else 0.0,
                       "method":" + ".join(sorted({c['method'] for c in claims})) or "none",
                       "assisted_claims":sum(c['method']=='ollama_assisted' for c in claims),
                       "invalid_citation_ids":[],
                       "model_error":None,
                       "evidence_conflicts":len([c for c in conflicts if c.get('is_contradiction')]),
                       "version_differences":len([c for c in conflicts if not c.get('is_contradiction')]),
                       "meta_persisted":False}}


@app.post("/api/ask")
def ask_question(request:AskRequest,db:Session=Depends(get_db)):
    if not request.question.strip(): raise HTTPException(400,"Question cannot be empty")
    try: result=ask(db,request.question.strip(),request.demo_mode,request.top_k)
    except OllamaUnavailable as exc: raise HTTPException(503,str(exc))
    except (semantic.SemanticUnavailable, rerank.RerankUnavailable) as exc: raise HTTPException(503,str(exc))
    db.add(QueryRun(id=result['id'],question=request.question,answer=result['answer'],status=result['reliability']['status'],recovery_attempts=result['recovery_attempts'],validated=result['validated']))
    db.flush()
    persist_verification(db,result)
    db.flush()
    persist_recovery(db,result)
    db.commit(); return result


@app.get("/api/runs/{run_id}/verification")
def run_verification(run_id:str,db:Session=Depends(get_db)):
    run=db.get(QueryRun,run_id)
    if not run: raise HTTPException(404,"Run not found")
    return stored_verification(run,db)


@app.get("/api/verification/latest")
def latest_verification(db:Session=Depends(get_db)):
    """Latest stored run that has persisted claims, for reload-safe claim views."""
    run=db.query(QueryRun).join(Claim,Claim.run_id==QueryRun.id).filter(Claim.kind!=ATTEMPT_SNAPSHOT_KIND).order_by(QueryRun.created_at.desc()).first()
    if not run: return {"run":None,"claims":[],"evidence_conflicts":[],"summary":None}
    return stored_verification(run,db)


@app.get("/api/recovery/runs")
def recovery_runs(db:Session=Depends(get_db)):
    """Recent runs with their stored decision and attempt count."""
    rows=db.query(QueryRun).order_by(QueryRun.created_at.desc()).limit(30).all()
    decisions={d.run_id:d.decision for d in db.query(RunDecision).filter(RunDecision.run_id.in_([r.id for r in rows] or [''])).all()}
    counts={run_id:count for run_id,count in db.query(RecoveryAttempt.run_id, func.count(RecoveryAttempt.id)).filter(RecoveryAttempt.run_id.in_([r.id for r in rows] or [''])).group_by(RecoveryAttempt.run_id).all()}
    return [{"id":r.id,"question":r.question,"status":r.status,"validated":r.validated,
             "created_at":r.created_at.isoformat(),"decision":decisions.get(r.id),
             "attempts":counts.get(r.id,0)} for r in rows]


@app.get("/api/runs/{run_id}/recovery")
def run_recovery(run_id:str,db:Session=Depends(get_db)):
    run=db.get(QueryRun,run_id)
    if not run: raise HTTPException(404,"Run not found")
    return stored_recovery(run,db)


@app.get("/api/recovery/latest")
def latest_recovery(db:Session=Depends(get_db)):
    """Most recent stored recovery decision, with its complete attempt trail."""
    decision=db.query(RunDecision).order_by(RunDecision.created_at.desc()).first()
    if not decision: return {"run":None,"attempts":[],"decision":None,"claims":[],"summary":None}
    run=db.get(QueryRun,decision.run_id)
    if not run: return {"run":None,"attempts":[],"decision":None,"claims":[],"summary":None}
    return stored_recovery(run,db)

@app.get("/api/history")
def history(db:Session=Depends(get_db)):
    rows=db.query(QueryRun).order_by(QueryRun.created_at.desc()).limit(20).all()
    return [{"id":r.id,"question":r.question,"answer":r.answer,"status":r.status,"recovery_attempts":r.recovery_attempts,"validated":r.validated,"created_at":r.created_at.isoformat()} for r in rows]

@app.get("/api/stats")
def stats(db:Session=Depends(get_db)):
    """Aggregates computed only from rows that already exist.

    Claim counters come from persisted CP3-C rows, so runs recorded before the
    claim tables existed contribute nothing rather than a guessed number.
    """
    docs=db.query(Document).count(); chunks=db.query(Chunk).count(); runs=db.query(QueryRun).all()
    claim_rows=db.query(Claim).filter(Claim.kind!=ATTEMPT_SNAPSHOT_KIND).all()
    attempt_rows=db.query(RecoveryAttempt).all()
    decision_rows=db.query(RunDecision).all()
    breakdown={}
    for run in runs: breakdown[run.status]=breakdown.get(run.status,0)+1
    latest=max((r.created_at for r in runs), default=None)
    if attempt_rows:
        attempted=len(attempt_rows)
        recovered=sum(1 for row in attempt_rows if row.recovered)
        failed=attempted-recovered
    else:
        attempted=sum(r.recovery_attempts for r in runs)
        recovered=sum(1 for r in runs if r.recovery_attempts>0 and r.validated)
        failed=max(0,sum(1 for r in runs if r.recovery_attempts>0 and not r.validated))
    decision_counts={}
    for row in decision_rows: decision_counts[row.decision]=decision_counts.get(row.decision,0)+1
    attempt_decision_counts={}
    for row in attempt_rows: attempt_decision_counts[row.decision]=attempt_decision_counts.get(row.decision,0)+1
    abstentions=decision_counts.get("ABSTAIN",0) if decision_rows else sum(1 for r in runs if r.status in ("LOW","INSUFFICIENT EVIDENCE"))
    return {"documents":docs,"chunks":chunks,"queries":len(runs),
            "successful_validations":sum(1 for r in runs if r.validated),
            "recovery_attempts":attempted,
            "successful_recoveries":recovered,
            "failed_recoveries":failed,
            "abstentions":abstentions,
            "final_decision_distribution":[{"decision":d,"count":c} for d,c in sorted(decision_counts.items(), key=lambda item:(-item[1],item[0]))],
            "attempt_decision_distribution":[{"decision":d,"count":c} for d,c in sorted(attempt_decision_counts.items(), key=lambda item:(-item[1],item[0]))],
            "metric_definitions":{
                "recovery_attempts":"Persisted claim-recovery attempts; each row is one targeted retrieval and re-verification of a single unmet claim.",
                "successful_recoveries":"Attempts whose claim moved from below the configured evidence threshold to return-eligible after recovery.",
                "failed_recoveries":"Attempts that did not make their claim return-eligible.",
                "abstentions":"Final ABSTAIN decisions across stored runs (legacy runs without a decision row use their stored status).",
                "final_decision_distribution":"Stored final decisions per run: RETURN, or ABSTAIN after recovery budget/reasons.",
                "attempt_decision_distribution":"Decision recorded at the end of each individual recovery attempt.",
            },
            "insufficient_evidence":sum(1 for r in runs if r.status=="INSUFFICIENT EVIDENCE"),
            "conflicted_runs":sum(1 for r in runs if r.status=="LOW"),
            "status_breakdown":[{"status":s,"count":c} for s,c in sorted(breakdown.items(), key=lambda item:(-item[1],item[0]))],
            "claims":len(claim_rows),
            "supported_claims":sum(1 for c in claim_rows if c.status=="SUPPORTED"),
            "contradicted_claims":sum(1 for c in claim_rows if c.status=="CONTRADICTED"),
            "insufficient_claims":sum(1 for c in claim_rows if c.status=="INSUFFICIENT"),
            "average_chunks_per_document":round(chunks/docs,1) if docs else 0,
            "latest_run_at":latest.isoformat() if latest else None}

@app.get("/api/retrieval/status")
def retrieval_status(db:Session=Depends(get_db)):
    """Live retrieval configuration, corpus and embedding index state."""
    return {"corpus":{"documents":db.query(Document).count(),"chunks":db.query(Chunk).count()},
            "embeddings":semantic.embedding_status(db),
            "models":{"embedding":semantic.model_info(),"rerank":rerank.model_info()},
            "config":{"retrieval_mode":settings.retrieval_mode,"top_k":settings.top_k,
                      "weights":{"lexical":settings.hybrid_weight_lexical,"bm25":settings.hybrid_weight_bm25,"semantic":settings.hybrid_weight_semantic},
                      "rerank_candidates":settings.rerank_candidates,"rrf_k":comparison.hybrid.RRF_K},
            "methods":comparison.METHOD_SPECS,
            "database":migration.database_info(engine)}

@app.post("/api/retrieval/compare")
def retrieval_compare(request:CompareRequest,db:Session=Depends(get_db)):
    """Run the five retrieval methods over the same query and chunk corpus."""
    query=request.query.strip()
    if not query: raise HTTPException(400,"Query cannot be empty")
    if not 1 <= request.top_k <= 20: raise HTTPException(400,"top_k must be between 1 and 20")
    unknown=set(request.methods or []) - set(comparison.METHOD_IDS)
    if unknown: raise HTTPException(400,f"Unknown retrieval method(s): {', '.join(sorted(unknown))}")
    return comparison.compare(db,query,request.top_k,request.methods,
                              weights={"lexical":settings.hybrid_weight_lexical,"bm25":settings.hybrid_weight_bm25,"semantic":settings.hybrid_weight_semantic},
                              rerank_candidates=settings.rerank_candidates)

@app.post("/api/embeddings/backfill")
def embeddings_backfill(request:BackfillRequest,db:Session=Depends(get_db)):
    """Resumable batched embedding build; each committed batch is durable."""
    if not 1 <= request.batch_size <= 256: raise HTTPException(400,"batch_size must be between 1 and 256")
    try: stats=semantic.ensure_embeddings(db,request.batch_size)
    except semantic.SemanticUnavailable as exc: raise HTTPException(503,str(exc))
    return {**stats,"status":semantic.embedding_status(db)}

@app.get("/api/retrieval/questions")
def retrieval_questions(db:Session=Depends(get_db)):
    """Distinct questions already stored, for a real comparison query picker."""
    seen:list[str]=[]
    for (question,) in db.query(QueryRun.question).order_by(QueryRun.created_at.desc()).limit(60).all():
        if question not in seen: seen.append(question)
    return [{"question":q} for q in seen[:20]]

@app.post("/api/demo/seed")
def seed_demo(db:Session=Depends(get_db)):
    existing={d.name for d in db.query(Document).all()}; out=[]
    base=Path(__file__).resolve().parent.parent/"sample_docs"
    for name in ["2024_university_attendance_policy.txt","2025_university_attendance_policy.txt"]:
        if name in existing: continue
        content=(base/name).read_bytes(); did=str(uuid.uuid4()); doc=Document(id=did,name=name,status="processed",chunk_count=0)
        for page,text in chunk_pages(extract_text(name,content)):
            db.add(Chunk(id=str(uuid.uuid4()),document_id=did,text=text,page=page,vector=str(embed(text)))); doc.chunk_count+=1
        db.add(doc); out.append(name)
    db.commit(); return {"seeded":out,"note":"Sample documents are illustrative demo policies, not actual university policy."}
