from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="WORKSPACE_", env_file=".env")

    database_url: str = "sqlite:///./data/workspace.db"
    repos_root: str = "./repos"
    command_timeout: int = 300
    auto_archive_done_days: int = 7  # DONE tasks are archived after this many days; 0 disables
    qdrant_url: str = "http://localhost:6333"  # ":memory:" for tests
    embedder: str = "fastembed"  # or "hash" (tests/offline)
    embedding_model: str = "Qwen/Qwen3-Embedding-0.6B-Q"  # multilingual; English-only bge models fail on Spanish queries
    # Instruction-aware models encode queries as "Instruct: <subtask>\nQuery:<text>"; empty disables it.
    query_instruction: str = ("Given a software engineering question or problem description, "
                              "retrieve the relevant guide or documentation section that best addresses it")
    sparse_model: str = "Qdrant/bm25"
    hybrid_search: bool = True  # dense + BM25 fused with weighted RRF
    dense_weight: float = 0.9  # BM25 is English-only, so it only breaks ties; at 0.5 it hurt Spanish queries
    search_min_dense_score: float = 0.30  # filter noise from real cosine embeddings (bypassed for hash embedder)
    # Hostnames (no port) the API answers to; blocks DNS rebinding and cross-site requests from other web pages.
    allowed_hosts: str = "localhost,127.0.0.1,[::1]"


settings = Settings()
