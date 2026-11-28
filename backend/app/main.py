import uuid
from pathlib import Path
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
from .config import settings

Base.metadata.create_all(bind=engine)
app=FastAPI(title="RAGFlow",version="0.1.0",description="Evidence-focused RAG prototype. Demo mode uses deterministic lexical retrieval; it is not an LLM.")
app.add_middleware(CORSMiddleware,allow_origins=["http://localhost:3000"],allow_methods=["*"],allow_headers=["*"])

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

@app.get("/api/health")
def health(): return {"status":"ok","mode":"deterministic demo available","model":settings.ollama_model}

@app.get("/api/settings")
def get_settings():
    return {"ollama_url":settings.ollama_url,"ollama_model":settings.ollama_model,"embedding_model":settings.embedding_model,"top_k":settings.top_k,"similarity_threshold":settings.similarity_threshold,"max_recovery_attempts":settings.max_recovery_attempts}

@app.put("/api/settings")
def update_settings(body:SettingsUpdate):
    if body.top_k < 1 or body.max_recovery_attempts < 0 or not 0 <= body.similarity_threshold <= 1:
        raise HTTPException(400,"top_k must be positive, recovery attempts non-negative, and threshold between 0 and 1")
    for key,value in body.model_dump().items(): setattr(settings,key,value)
    return get_settings()

@app.get("/api/documents")
def list_documents(db:Session=Depends(get_db)):
    return [{"id":d.id,"name":d.name,"status":d.status,"chunk_count":d.chunk_count,"created_at":d.created_at.isoformat()} for d in db.query(Document).order_by(Document.created_at.desc()).all()]

@app.post("/api/documents")
async def upload_documents(files:list[UploadFile]=File(...),db:Session=Depends(get_db)):
    created=[]
    for file in files:
        content=await file.read()
        try: pages=extract_text(file.filename or "upload.txt",content)
        except Exception as exc: raise HTTPException(400,str(exc))
        did=str(uuid.uuid4()); doc=Document(id=did,name=file.filename or "uploaded file",status="processed",chunk_count=0)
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
    docs=db.query(Document).count(); chunks=db.query(Chunk).count(); runs=db.query(QueryRun).all()
    return {"documents":docs,"chunks":chunks,"queries":len(runs),"successful_validations":sum(r.validated for r in runs),"recovery_attempts":sum(r.recovery_attempts for r in runs),"insufficient_evidence":sum(r.status=="INSUFFICIENT EVIDENCE" for r in runs)}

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
