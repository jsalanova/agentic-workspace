from datetime import datetime
from typing import Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field


class GuideIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    content: str = Field(..., min_length=1, description="Markdown.")
    project_id: Optional[int] = Field(None, description="Omit for a global guide visible in every project.")


class GuideUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    content: Optional[str] = Field(None, min_length=1)
    project_id: Optional[int] = None
    update_scope: bool = Field(False, description="Set true to update project_id (including changing to global null).")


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
    confidence: Optional[str] = Field(None, description="'high', 'medium', or 'low'.")
    kind: str = Field(..., description="'guide', 'task_doc', 'repo_doc', 'note', or 'project_context'.")
    title: str = Field(..., description="Guide title, '<task title> / <doc name>', '<repo> / <file>', or '<task> · <kind>'.")
    heading: str
    text: str
    project_id: Optional[int]
    task_id: Optional[int] = None
    doc_name: Optional[str] = None
    guide_id: Optional[int] = None
    note_id: Optional[int] = None
    repo_name: Optional[str] = None
    file_path: Optional[str] = None


class SearchOut(BaseModel):
    query: str
    hits: List[Hit]


class StatusOut(BaseModel):
    ok: bool
    embedder: str
    points: int = 0
    by_kind: Dict[str, int] = Field(default_factory=dict)
    error: Optional[str] = None


class ReindexOut(BaseModel):
    guides: int
    task_docs: int
    repo_files: int = 0
    notes: int = 0
    contexts: int = 0
    chunks: int


class RepoIndexOut(BaseModel):
    repos: int
    files: int
    chunks: int


class RepoIndexStatusItem(BaseModel):
    repo_id: int
    repo_name: str
    files: int = 0
    file_paths: List[str] = Field(default_factory=list)
    chunks: int = 0
    indexed_at: Optional[str] = None
    indexed_sha: Optional[str] = None
    head_sha: Optional[str] = None
    stale: bool = False


class RepoDocOut(BaseModel):
    repo_name: str
    file_path: str
    title: str
    content: str


class SeedOut(BaseModel):
    created: List[str] = Field(default_factory=list)
    skipped: int = 0
    total_builtin: int = 0
