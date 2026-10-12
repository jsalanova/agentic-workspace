from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="WORKSPACE_", env_file=".env")

    database_url: str = "sqlite:///./data/workspace.db"
    projects_dir: str = "./projects"
    command_timeout: int = 300


settings = Settings()
