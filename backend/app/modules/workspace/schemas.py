from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.modules.kanban.models import Priority


class CheckpointIn(BaseModel):
    name: str = Field(max_length=160, pattern=r"\S")
    description: str = Field(default="", max_length=2000)
    source: Literal["manual", "executor", "cli"] = "manual"
    agent: Optional[str] = Field(default=None, max_length=100)


class RestoreIn(BaseModel):
    preview: str = Field(pattern=r"^[0-9a-f]{64}$")
    confirm: Literal[True]


class FindingIn(BaseModel):
    file: int = Field(ge=1)
    line: int = Field(description="New line number, or negative old number for a deletion.")
    severity: Priority
    title: str = Field(max_length=280, pattern=r"\S")
    detail: str = Field(max_length=5000, pattern=r"\S")
    criterion: str = Field(max_length=1000, pattern=r"\S")


class ReviewReportIn(BaseModel):
    snapshot: str = Field(pattern=r"^[0-9a-f]{64}$")
    findings: List[FindingIn] = Field(max_length=100)


class FindingDecision(BaseModel):
    report_id: str
    action: Literal["dismiss", "create"]


class RepoWorkspace(BaseModel):
    repo_id: int
    repo_name: str
    path: str
    worktree_path: Optional[str] = Field(None, description="Isolated git worktree path when worktree mode is active.")
    worktree_size_bytes: Optional[int] = Field(None, description="Approximate disk size of the isolated worktree in bytes.")
    verify_command: Optional[str]
    is_repo: bool
    current_branch: Optional[str]
    clean: Optional[bool]
    task_branch: Optional[str] = Field(None, description="Branch created for this task in this repo, if any.")
    base_branch: Optional[str] = None


class BranchOut(BaseModel):
    repo_id: int
    repo_name: str
    branch: str
    base_branch: str
    worktree_path: Optional[str] = None


class TaskOverlap(BaseModel):
    other_task_id: int
    other_task_title: str
    repo_id: int
    repo_name: str
    files: List[str]


class ProjectWorktreeItem(BaseModel):
    task_id: int
    task_title: str
    task_status: str
    archived: bool
    repo_id: int
    repo_name: str
    branch: str
    worktree_path: str
    exists: bool
    clean: Optional[bool] = None
    size_bytes: int = 0


class ProjectWorktreesOut(BaseModel):
    items: List[ProjectWorktreeItem]
    total_bytes: int = 0


class PruneWorktreesOut(BaseModel):
    removed: int
    freed_bytes: int
    skipped_dirty: int


class CommitIn(BaseModel):
    message: str = Field(..., min_length=1, max_length=500, description="Commit message; prefixed with '[task #id]'.")
    subtask_id: Optional[int] = Field(None, description="Subtask of this task the commit belongs to (adds a note to it).")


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
    task_id: Optional[int]
    subtask_id: Optional[int]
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
    account: Optional[str] = Field(None, pattern=r"^[A-Za-z0-9_.@-]{1,100}$", description="GitHub login active in the CLI.")


class TerminalUsageIn(BaseModel):
    cli_session: str = Field(..., pattern=r"^[A-Za-z0-9-]{8,64}$")
    aic: float = Field(0, ge=0)
    requests: int = Field(0, ge=0)
    tokens: int = Field(0, ge=0)
    models: Dict[str, Dict[str, int]] = Field(default_factory=dict)


class AccountQuotaIn(BaseModel):
    used: int = Field(..., ge=0)
    limit: int = Field(..., gt=0)


class CliQuotaIn(BaseModel):
    payload: Dict[str, Any] = Field(default_factory=dict)


class TerminalUsageBatch(BaseModel):
    sessions: List[TerminalUsageIn] = Field(..., max_length=2000)


class TerminalSessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    task_id: int
    key: str
    cli_session: str
    cli: str
    mode: str
    focus: str
    title: str
    model: Optional[str] = None
    effort: Optional[str] = None
    max_credits: Optional[str] = None
    account: Optional[str] = None
    usage_aic: float = 0
    usage_requests: int = 0
    usage_tokens: int = 0
    usage_models: Optional[Dict[str, Dict[str, int]]] = None
    usage_at: Optional[datetime] = None
    created_at: datetime
    last_opened_at: datetime

    @field_validator("usage_aic", "usage_requests", "usage_tokens", mode="before")
    @classmethod
    def _null_is_zero(cls, v):  # rows created before the usage columns existed hold NULL
        return v or 0


AGENT_MODES = ("executor", "planner", "reviewer", "researcher", "initiative")


class ModeSettingIn(BaseModel):
    model: Optional[str] = Field(None, pattern=r"^[A-Za-z0-9._:/-]{1,60}$")
    effort: Optional[str] = Field(None, pattern=r"^(none|minimal|low|medium|high|xhigh|max)$")
    max_credits: Optional[str] = Field(None, pattern=r"^\d{1,6}(\.\d{1,2})?$")


class ModeSettingOut(ModeSettingIn):
    cli: str = "copilot"
    mode: str


class ModelOptionIn(BaseModel):
    model_id: str = Field(..., pattern=r"^[A-Za-z0-9._:/-]{1,60}$")
    label: str = Field("", max_length=100)
    category: str = Field("", max_length=30)


class ModelOptionOut(ModelOptionIn):
    synced_at: Optional[datetime] = Field(None, description="NULL = built-in suggestion, never synced.")


class ModelCatalogIn(BaseModel):
    models: List[ModelOptionIn] = Field(..., min_length=1, max_length=200)


class RoutingConfig(BaseModel):
    modes: Dict[str, Optional[str]] = Field(
        default_factory=dict,
        description="Per-mode default CLI ('copilot' | 'agy' | 'claude' | null to follow active CLI).",
    )
    budget_warn_pct: int = Field(80, ge=50, le=99, description="Soft quota warning threshold percentage (50-99).")


class PipelinePrepareOut(BaseModel):
    subtask_id: int
    subtask_title: str
    checkpoint_id: Optional[int] = None
    branches: List[BranchOut] = Field(default_factory=list)
    executor_cli: Optional[str] = None
    reviewer_cli: Optional[str] = None
