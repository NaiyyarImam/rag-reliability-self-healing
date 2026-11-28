from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.db import Base
from app.models import Document, Chunk
from app.services.processing import extract_text, chunk_pages
from app.services.retrieval import embed, retrieve
from app.services.validation import validate_context, extract_claims, verify_claims
from app.services.pipeline import ask

def setup_db():
    engine=create_engine("sqlite://",connect_args={"check_same_thread":False},poolclass=__import__('sqlalchemy').pool.StaticPool)
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)()

def add_doc(db,name,text):
    doc=Document(id=name,name=name,status="processed",chunk_count=1)
    db.add(doc); db.flush()
    db.add(Chunk(id=name+"-1",document_id=name,text=text,page=1,vector=str(embed(text))))
    db.commit()

def test_processing_and_chunk_metadata():
    pages=extract_text("policy.txt",b"one two three four five")
    chunks=chunk_pages(pages,size=3,overlap=1)
    assert chunks==[(None,"one two three"),(None,"three four five")]

def test_retrieval_returns_real_source_metadata():
    db=setup_db(); add_doc(db,"attendance.txt","Students need 80 percent attendance in each course.")
    hits=retrieve(db,"attendance requirement",5,0)
    assert hits and hits[0]["document_name"]=="attendance.txt"
    assert hits[0]["page"]==1 and "80 percent" in hits[0]["text"]

def test_explicit_session_range_prefers_matching_period_when_available():
    db=setup_db()
    add_doc(db,"2024.txt","2024 attendance rule for academic session 2024–2025 is 75 percent.")
    add_doc(db,"2025.txt","2025 attendance rule for academic session 2025–2026 is 80 percent.")
    hits=retrieve(db,"What attendance rule applies in 2025–2026?",5,0)
    assert hits and {hit["document_name"] for hit in hits}=={"2025.txt"}

def test_year_gap_causes_abstention_after_bounded_recovery():
    db=setup_db()
    add_doc(db,"2025.txt","2025 University Attendance Policy. Students must attend 80 percent of teaching sessions during academic session 2025–2026.")
    result=ask(db,"What is the attendance requirement for the 2026 academic session?",True,5)
    assert result["reliability"]["status"]=="INSUFFICIENT EVIDENCE"
    assert result["recovery_attempts"]>=1
    assert "do not establish" in result["answer"]

def test_recovery_attempt_limit_is_enforced():
    from app.config import settings
    db=setup_db(); previous=settings.max_recovery_attempts
    try:
        settings.max_recovery_attempts=1
        result=ask(db,"A question with no matching evidence",True,5)
        assert result["recovery_attempts"]==1
        assert result["reliability"]["status"]=="INSUFFICIENT EVIDENCE"
    finally: settings.max_recovery_attempts=previous

def test_unsupported_generated_claim_triggers_retrieval_regeneration_and_recheck(monkeypatch):
    import app.services.pipeline as pipeline
    db=setup_db()
    add_doc(db,"policy.txt","The attendance requirement is 80 percent.")
    responses=iter([("The policy allows pets.","ollama"),("The attendance requirement is 80 percent.","ollama")])
    monkeypatch.setattr(pipeline,"generate",lambda *args,**kwargs: next(responses))
    previous=pipeline.settings.max_recovery_attempts
    try:
        pipeline.settings.max_recovery_attempts=2
        result=pipeline.ask(db,"What is the attendance requirement?",False,5)
    finally: pipeline.settings.max_recovery_attempts=previous
    stages=[item["stage"] for item in result["recovery_log"]]
    assert result["recovery_attempts"]==1
    assert "regeneration" in stages and "revalidation" in stages
    assert result["validated"]
    assert result["answer"]=="The attendance requirement is 80 percent."

def test_ollama_connection_failure_is_explicit(monkeypatch):
    import pytest
    from app.services import generation
    def unreachable(*args,**kwargs): raise OSError("connection refused")
    monkeypatch.setattr(generation.httpx,"post",unreachable)
    with pytest.raises(generation.OllamaUnavailable,match="Could not reach Ollama"):
        generation.generate("Question?",[],False)

def test_claim_extraction_and_verification_expose_labels():
    chunks=[{"chunk_id":"c","document_id":"d","document_name":"policy.txt","page":1,"text":"Students must attend 80 percent of scheduled teaching sessions."}]
    claims=extract_claims("Students must attend 80 percent of scheduled teaching sessions. Fees are waived.")
    checked=verify_claims(claims,chunks)
    assert len(checked)==2
    assert checked[0]["label"]=="Supported"
    assert checked[1]["label"]=="Unsupported"

def test_context_validation_flags_missing_year():
    chunks=[{"text":"Attendance requirements for 2025–2026 academic session are 80 percent."}]
    result=validate_context("What is the requirement in 2026?",chunks)
    assert result["date_gap"] and not result["sufficient"]

def test_exact_academic_year_range_is_recognized_as_covered():
    chunks=[{"text":"The policy applies to the 2025–2026 academic session and requires 80 percent attendance."}]
    result=validate_context("What is the 2025–2026 attendance requirement?",chunks)
    assert not result["date_gap"] and result["sufficient"]

def test_same_period_numeric_conflict_is_exposed_not_answered_as_fact():
    db=setup_db()
    add_doc(db,"policy-a.txt","2025 attendance policy: Students must attend at least 75 percent of scheduled teaching sessions in each course.")
    add_doc(db,"policy-b.txt","2025 attendance policy: Students must attend at least 80 percent of scheduled teaching sessions in each course.")
    result=ask(db,"What attendance requirement applies in 2025?",True,5)
    assert result["context_validation"]["contradiction_candidates"]
    assert result["reliability"]["verification_status"]=="conflict_detected"
    assert "Conflicting evidence" in result["answer"]
    assert not result["validated"]

def test_multi_document_question_returns_multiple_sources():
    db=setup_db()
    add_doc(db,"attendance.txt","The attendance requirement is 80 percent of scheduled teaching sessions.")
    add_doc(db,"exceptions.txt","Documented medical exceptions may be considered by the relevant dean.")
    result=ask(db,"What is the attendance requirement and what exceptions apply?",True,5)
    names={chunk["document_name"] for chunk in result["chunks"]}
    assert names=={"attendance.txt","exceptions.txt"}

def test_api_health_settings_and_stats():
    from fastapi.testclient import TestClient
    from app.main import app
    client=TestClient(app)
    assert client.get("/api/health").json()["status"]=="ok"
    settings=client.get("/api/settings").json()
    assert settings["top_k"]>=1
    bad=client.put("/api/settings",json={**settings,"top_k":0})
    assert bad.status_code==400
    updated=client.put("/api/settings",json={**settings,"top_k":settings["top_k"]+1})
    assert updated.status_code==200 and updated.json()["top_k"]==settings["top_k"]+1
    assert client.put("/api/settings",json=settings).status_code==200
    assert "documents" in client.get("/api/stats").json()

def test_upload_txt_docx_pdf_and_query_routes():
    import io
    from docx import Document as Docx
    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from app.db import get_db
    from app.main import app

    test_engine=create_engine("sqlite://",connect_args={"check_same_thread":False},poolclass=__import__('sqlalchemy').pool.StaticPool)
    Base.metadata.create_all(test_engine)
    TestSession=sessionmaker(bind=test_engine)
    def override_db():
        db=TestSession()
        try: yield db
        finally: db.close()
    app.dependency_overrides[get_db]=override_db
    docx_io=io.BytesIO(); doc=Docx(); doc.add_paragraph("DOCX policy: minimum attendance is 80 percent."); doc.save(docx_io)

    pdf_objects=[b"<< /Type /Catalog /Pages 2 0 R >>",b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    stream=b"BT /F1 12 Tf 20 200 Td (PDF policy: attendance minimum 75 percent.) Tj ET"
    pdf_objects.append(b"<< /Length "+str(len(stream)).encode()+b" >>\nstream\n"+stream+b"\nendstream")
    pdf=b"%PDF-1.4\n"; offsets=[0]
    for index,obj in enumerate(pdf_objects,1):
        offsets.append(len(pdf)); pdf+=f"{index} 0 obj\n".encode()+obj+b"\nendobj\n"
    xref=len(pdf); pdf+=f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode()
    for offset in offsets[1:]: pdf+=f"{offset:010d} 00000 n \n".encode()
    pdf+=f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    files=[("files",("notes.txt",b"TXT policy: attendance minimum is 85 percent.","text/plain")),("files",("brief.docx",docx_io.getvalue(),"application/vnd.openxmlformats-officedocument.wordprocessingml.document")),("files",("policy.pdf",pdf,"application/pdf"))]
    try:
        client=TestClient(app)
        upload=client.post("/api/documents",files=files)
        assert upload.status_code==200,upload.text
        names={row["name"] for row in upload.json()}
        assert names=={"notes.txt","brief.docx","policy.pdf"}
        listed=client.get("/api/documents").json()
        assert len(listed)==3 and all(row["chunk_count"]>0 for row in listed)
        pdf_row=next(row for row in listed if row["name"]=="policy.pdf")
        from app.models import Chunk
        with TestSession() as db:
            pdf_chunk=db.query(Chunk).filter_by(document_id=pdf_row["id"]).one()
            assert pdf_chunk.page==1 and "75 percent" in pdf_chunk.text
        answer=client.post("/api/ask",json={"question":"What attendance minimum is stated?","demo_mode":True})
        assert answer.status_code==200 and answer.json()["chunks"]
        assert client.get("/api/history").json()
        deleted=client.delete(f"/api/documents/{pdf_row['id']}")
        assert deleted.status_code==200 and len(client.get("/api/documents").json())==2
    finally:
        app.dependency_overrides.pop(get_db,None)
        test_engine.dispose()
