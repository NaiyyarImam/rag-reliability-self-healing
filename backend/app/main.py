import uuid
from datetime import datetime, UTC
from pathlib import Path

import httpx
from fastapi import FastAPI, Depends, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy.orm import Session
from .db import Base, engine, get_db
from .models import Document, Chunk, QueryRun
from .services.processing import extract_text, chunk_pages
from .services.retrieval import embed
from .services.pipeline import ask
from .services.generation import OllamaUnavailable
from .services import runtime_settings
from .config import settings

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

class SettingsUpdate(BaseModel):
    ollama_url: str
    ollama_model: str
    embedding_model: str
    top_k: int
    similarity_threshold: float
    max_recovery_attempts: int

def current_settings() -> dict:
    return {"ollama_url":settings.ollama_url,"ollama_model":settings.ollama_model,"embedding_model":settings.embedding_model,"top_k":settings.top_k,"similarity_threshold":settings.similarity_threshold,"max_recovery_attempts":settings.max_recovery_attempts}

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
    db.delete(doc); db.commit(); return {"deleted":document_id}

@app.post("/api/ask")
def ask_question(request:AskRequest,db:Session=Depends(get_db)):
    if not request.question.strip(): raise HTTPException(400,"Question cannot be empty")
    try: result=ask(db,request.question.strip(),request.demo_mode,request.top_k)
    except OllamaUnavailable as exc: raise HTTPException(503,str(exc))
    db.add(QueryRun(id=result['id'],question=request.question,answer=result['answer'],status=result['reliability']['status'],recovery_attempts=result['recovery_attempts'],validated=result['validated']))
    db.commit(); return result

@app.get("/api/history")
def history(db:Session=Depends(get_db)):
    rows=db.query(QueryRun).order_by(QueryRun.created_at.desc()).limit(20).all()
    return [{"id":r.id,"question":r.question,"answer":r.answer,"status":r.status,"recovery_attempts":r.recovery_attempts,"validated":r.validated,"created_at":r.created_at.isoformat()} for r in rows]

@app.get("/api/stats")
def stats(db:Session=Depends(get_db)):
    """Aggregates computed only from rows that already exist.

    Claim-level counters are deliberately absent: claims and recovery traces are
    not persisted per run yet, so reporting totals for them would be invented.
    """
    docs=db.query(Document).count(); chunks=db.query(Chunk).count(); runs=db.query(QueryRun).all()
    breakdown={}
    for run in runs: breakdown[run.status]=breakdown.get(run.status,0)+1
    latest=max((r.created_at for r in runs), default=None)
    return {"documents":docs,"chunks":chunks,"queries":len(runs),
            "successful_validations":sum(1 for r in runs if r.validated),
            "recovery_attempts":sum(r.recovery_attempts for r in runs),
            "insufficient_evidence":sum(1 for r in runs if r.status=="INSUFFICIENT EVIDENCE"),
            "successful_recoveries":sum(1 for r in runs if r.recovery_attempts>0 and r.validated),
            "conflicted_runs":sum(1 for r in runs if r.status=="LOW"),
            "status_breakdown":[{"status":s,"count":c} for s,c in sorted(breakdown.items(), key=lambda item:(-item[1],item[0]))],
            "average_chunks_per_document":round(chunks/docs,1) if docs else 0,
            "latest_run_at":latest.isoformat() if latest else None}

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
