from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class GuideIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    content: str = Field(..., min_length=1, description="Markdown.")
    project_id: Optional[int] = Field(None, description="Omit for a global guide visible in every project.")


class GuideUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    content: Optional[str] = Field(None, min_length=1)


class GuideOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    project_id: Optional[int]
    title: str
    size: int
    updated_at: datetime


class GuideDetail(GuideOut):
    content: str


class Hit(BaseModel):
    score: float
    kind: str = Field(..., description="'guide', 'task_doc', or 'repo_doc'.")
    title: str = Field(..., description="Guide title, '<task title> / <doc name>', or '<repo> / <file>'.")
    heading: str
    text: str
    project_id: Optional[int]
    task_id: Optional[int] = None
    doc_name: Optional[str] = None
    guide_id: Optional[int] = None
    repo_name: Optional[str] = None
    file_path: Optional[str] = None


class SearchOut(BaseModel):
    query: str
    hits: List[Hit]


class StatusOut(BaseModel):
    ok: bool
    embedder: str
    points: int = 0
    error: Optional[str] = None


class ReindexOut(BaseModel):
    guides: int
    task_docs: int
    repo_files: int = 0
    chunks: int


class RepoIndexOut(BaseModel):
    repos: int
    files: int
    chunks: int
