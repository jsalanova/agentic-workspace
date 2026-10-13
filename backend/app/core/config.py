from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="WORKSPACE_", env_file=".env")

    database_url: str = "sqlite:///./data/workspace.db"
    repos_root: str = "./repos"
    command_timeout: int = 300
    # Hostnames (no port) the API answers to; blocks DNS rebinding and cross-site requests from other web pages.
    allowed_hosts: str = "localhost,127.0.0.1,[::1]"


settings = Settings()
