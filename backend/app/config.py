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
    # UI-saved overrides live here, never in .env.
    runtime_settings_path: str = "runtime_settings.json"

settings = Settings()
