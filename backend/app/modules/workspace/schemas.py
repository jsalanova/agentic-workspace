from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class RepoWorkspace(BaseModel):
    repo_id: int
    repo_name: str
    path: str
    verify_command: Optional[str]
    is_repo: bool
    current_branch: Optional[str]
    clean: Optional[bool]
    epic_branch: Optional[str] = Field(None, description="Branch created for this epic in this repo, if any.")
    base_branch: Optional[str] = None


class BranchOut(BaseModel):
    repo_id: int
    repo_name: str
    branch: str
    base_branch: str


class CommitIn(BaseModel):
    message: str = Field(..., min_length=1, max_length=500, description="Commit message; prefixed with '[epic #id]'.")
    task_id: Optional[int] = Field(None, description="Task of this epic the commit belongs to (adds a note to it).")


class CommitOut(BaseModel):
    sha: str
    message: str


class CommitInfo(BaseModel):
    sha: str
    subject: str


class RepoDiff(BaseModel):
    repo_id: int
    repo_name: str
    base_branch: str
    branch: str
    commits: List[CommitInfo]
    diff: str
    truncated: bool
    uncommitted_changes: bool = Field(..., description="True if the working tree has changes not yet committed.")


class CommandRunOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    project_id: int
    epic_id: Optional[int]
    task_id: Optional[int]
    repo_id: Optional[int]
    kind: str
    command: str
    exit_code: int
    output: str
    duration_ms: int
    created_at: datetime


class TerminalSessionIn(BaseModel):
    key: str = Field(..., pattern=r"^[A-Za-z0-9_-]{1,40}$")
    cli_session: str = Field(..., pattern=r"^[A-Za-z0-9-]{8,64}$", description="The CLI's own session id.")
    cli: str = Field(..., max_length=20)
    mode: str = Field(..., max_length=20)
    focus: str = Field("", max_length=64)
    title: str = Field("", max_length=300)
    model: Optional[str] = Field(None, pattern=r"^[A-Za-z0-9._:/-]{1,60}$")
    effort: Optional[str] = Field(None, pattern=r"^[a-z]{1,20}$")
    max_credits: Optional[str] = Field(None, pattern=r"^\d{1,6}(\.\d{1,2})?$")


class TerminalSessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    epic_id: int
    key: str
    cli_session: str
    cli: str
    mode: str
    focus: str
    title: str
    model: Optional[str] = None
    effort: Optional[str] = None
    max_credits: Optional[str] = None
    created_at: datetime
    last_opened_at: datetime


AGENT_MODES = ("executor", "planner", "reviewer", "researcher")


class ModeSettingIn(BaseModel):
    model: Optional[str] = Field(None, pattern=r"^[A-Za-z0-9._:/-]{1,60}$")
    effort: Optional[str] = Field(None, pattern=r"^(none|minimal|low|medium|high|xhigh|max)$")
    max_credits: Optional[str] = Field(None, pattern=r"^\d{1,6}(\.\d{1,2})?$")


class ModeSettingOut(ModeSettingIn):
    mode: str


class ModelOptionIn(BaseModel):
    model_id: str = Field(..., pattern=r"^[A-Za-z0-9._:/-]{1,60}$")
    label: str = Field("", max_length=100)
    category: str = Field("", max_length=30)


class ModelOptionOut(ModelOptionIn):
    synced_at: Optional[datetime] = Field(None, description="NULL = built-in suggestion, never synced.")


class ModelCatalogIn(BaseModel):
    models: List[ModelOptionIn] = Field(..., min_length=1, max_length=200)
