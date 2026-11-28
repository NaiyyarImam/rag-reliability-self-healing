import re
from pathlib import Path

def extract_text(filename: str, content: bytes) -> list[tuple[int | None, str]]:
    suffix = Path(filename).suffix.lower()
    if suffix == ".txt": return [(None, content.decode("utf-8", errors="replace"))]
    if suffix == ".pdf":
        from pypdf import PdfReader
        import io
        reader = PdfReader(io.BytesIO(content))
        return [(i + 1, page.extract_text() or "") for i, page in enumerate(reader.pages)]
    if suffix == ".docx":
        from docx import Document as Docx
        import io
        doc = Docx(io.BytesIO(content))
        return [(None, "\n".join(p.text for p in doc.paragraphs))]
    raise ValueError("Supported formats are PDF, TXT, and DOCX.")

def chunk_pages(pages: list[tuple[int | None, str]], size: int = 900, overlap: int = 120) -> list[tuple[int | None, str]]:
    result = []
    for page, text in pages:
        words = text.split()
        if not words: continue
        start = 0
        while start < len(words):
            part = " ".join(words[start:start + size])
            if part.strip(): result.append((page, part))
            if start + size >= len(words): break
            start += size - overlap
    return result
