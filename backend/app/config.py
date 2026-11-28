from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    database_url: str = "sqlite:///./ragflow.db"
    ollama_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.2"
    embedding_model: str = "local-bag-of-words-v1"
    top_k: int = 5
    similarity_threshold: float = 0.08
    max_recovery_attempts: int = 2

settings = Settings()
