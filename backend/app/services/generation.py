import httpx
from ..config import settings

class OllamaUnavailable(RuntimeError): pass

def generate(question: str, chunks: list[dict], demo_mode: bool = True) -> tuple[str, str]:
    context="\n\n".join(f"[{i+1}] {c['document_name']}: {c['text']}" for i,c in enumerate(chunks))
    if demo_mode:
        if not chunks: return "I cannot establish an answer from the available documents.", "deterministic_demo"
        # Show traceable snippets, without pretending to perform natural language generation.
        return "Deterministic demo mode: matching source excerpts are shown below; this mode does not perform LLM inference.\n\n" + "\n\n".join(f"[{i+1}] {c['text']}" for i,c in enumerate(chunks[:3])), "deterministic_demo"
    prompt=f"Answer only from the context. Cite sources as [1], [2]. If insufficient, say so.\nContext:\n{context}\nQuestion: {question}"
    try:
        response=httpx.post(f"{settings.ollama_url.rstrip('/')}/api/generate",json={"model":settings.ollama_model,"prompt":prompt,"stream":False},timeout=90)
        response.raise_for_status(); return response.json()["response"], "ollama"
    except Exception as exc: raise OllamaUnavailable(f"Could not reach Ollama at {settings.ollama_url}: {exc}") from exc
