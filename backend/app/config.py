from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    database_url: str = "sqlite:///./ragflow.db"
    ollama_url: str = "http://localhost:11434"
    # Verified installed tag from `ollama list`; override via .env or Settings UI.
    ollama_model: str = "hermes3-fast:latest"
    embedding_model: str = "local-bag-of-words-v1"
    top_k: int = 5
    similarity_threshold: float = 0.08
    max_recovery_attempts: int = 2
    # CP3-D bounded claim recovery. Limits are shared by the whole run.
    max_recovery_additional_chunks: int = 8
    max_recovery_seconds: float = 8.0
    min_evidence_threshold: float = 0.60
    recovery_retrieval_mode: str = "hybrid_rerank"
    # CP3-B retrieval configuration. The default keeps the pre-existing
    # lexical behaviour so stored runs and tests remain reproducible.
    retrieval_mode: str = "lexical"
    hybrid_weight_lexical: float = 1.0
    hybrid_weight_bm25: float = 1.0
    hybrid_weight_semantic: float = 1.0
    rerank_candidates: int = 20
    rerank_enabled: bool = True
    # UI-saved overrides live here, never in .env.
    runtime_settings_path: str = "runtime_settings.json"

settings = Settings()
