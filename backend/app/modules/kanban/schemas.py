from datetime import datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.modules.kanban.models import TaskStatus, Priority, ProjectStatus, SubtaskStatus
from app.modules.repos.schemas import RepoOut


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- Context ----------
class ContextBody(BaseModel):
    content: str = Field(..., description="Markdown content.")


class ContextOut(BaseModel):
    content: str


class AgentContext(BaseModel):
    """Everything an agent should read before working on a task."""

    global_context: str
    project_context: str
    task_title: str
    task_description: str
    repos: List[RepoOut] = Field(..., description="Repos the task may touch. The first is the project's primary repo.")
    combined: str = Field(..., description="All of the above as one Markdown document, ready to paste into a prompt.")


# ---------- Projects ----------
GateMode = Literal["warning", "required", "disabled"]


class QualityRules(BaseModel):
    model_config = ConfigDict(extra="forbid")
    verification: GateMode = "warning"
    ai_review: GateMode = "warning"
    findings: GateMode = "warning"


class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200, description="Unique project name.")
    description: str = ""
    repo_id: int = Field(..., description="Primary repo of the project (from GET /api/repos).")
    context_md: str = Field("", description="Project-wide context in Markdown.")
    default_template_id: Optional[int] = Field(None, description="Optional default task template ID for new tasks.")
    use_worktrees: bool = Field(False, description="Isolate each task in its own git worktree for parallel agent runs.")


class ProjectUpdate(BaseModel):
    quality_rules: Optional[QualityRules] = None
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    status: Optional[ProjectStatus] = Field(None, description="Use ARCHIVED to hide a finished project.")
    repo_id: Optional[int] = None
    default_template_id: Optional[int] = Field(None, description="Default task template ID; send null to clear.")
    use_worktrees: Optional[bool] = Field(None, description="Isolate each task in its own git worktree.")


class ProjectOut(ORM):
    id: int
    name: str
    description: str
    status: ProjectStatus
    repo_id: int
    repo: RepoOut
    default_template_id: Optional[int] = None
    use_worktrees: bool = False
    created_at: datetime
    updated_at: datetime
    quality_rules: QualityRules

    @field_validator("quality_rules", mode="before")
    @classmethod
    def default_rules(cls, value):
        return {} if value is None else value

    @field_validator("use_worktrees", mode="before")
    @classmethod
    def _null_worktrees(cls, v):
        return bool(v)


class ProjectDetail(ProjectOut):
    context_md: str
    task_counts: Dict[str, int] = Field(..., description="Number of tasks per status.")


# ---------- Tasks ----------
class TaskCreate(BaseModel):
    epic_id: Optional[int] = Field(None, description="Epic (of an initiative) this task belongs to.")
    title: str = Field(..., min_length=1, max_length=300)
    description: str = Field("", description="Requirements / scope of the task.")
    priority: Priority = Priority.MEDIUM
    repo_ids: List[int] = Field(
        default_factory=list, description="EXTRA repos this task touches (the project's repo is always included)."
    )
    branch_name: Optional[str] = Field(
        None, max_length=200, description="Git branch to use for this task. Empty = auto-generated `task-<id>-<slug>`."
    )
    template_id: Optional[int] = Field(
        None, description="Optional task template ID whose default skills and starter subtasks should be applied."
    )
    apply_template_skills: bool = Field(True, description="When template_id is set, wire its default skills.")
    apply_template_subtasks: bool = Field(True, description="When template_id is set, seed its starter subtasks.")


class TaskUpdate(BaseModel):
    epic_id: Optional[int] = Field(None, description="Move to this epic; send null to unassign.")
    title: Optional[str] = Field(None, min_length=1, max_length=300)
    description: Optional[str] = None
    priority: Optional[Priority] = None
    repo_ids: Optional[List[int]] = None
    branch_name: Optional[str] = Field(
        None, max_length=200, description="Custom git branch; empty string clears it. Locked once the branch is created."
    )


class TaskStatusChange(BaseModel):
    status: TaskStatus = Field(
        ..., description="DONE is rejected while any subtask of the task is not DONE."
    )


class TaskArchive(BaseModel):
    archived: bool = True


class TaskOut(ORM):
    id: int
    project_id: int
    epic_id: Optional[int] = None
    title: str
    description: str
    status: TaskStatus
    archived: bool = False
    priority: Priority
    branch_name: Optional[str] = None
    agent_overrides: Optional[Dict[str, dict]] = None
    repo_ids: List[int]
    subtask_counts: Dict[str, int]
    created_at: datetime
    updated_at: datetime

    @field_validator("archived", mode="before")
    @classmethod
    def _null_is_false(cls, v):
        return bool(v)


class TaskDetail(TaskOut):
    repos: List[RepoOut] = Field(..., description="All repos of the task; first is the project's primary repo.")
    use_worktrees: bool = False


class TaskBoard(BaseModel):
    project_id: int
    columns: Dict[TaskStatus, List[TaskOut]]
    archived_count: int = Field(0, description="Number of archived tasks of the project (not in `columns` unless asked).")


# ---------- Subtasks ----------
class SubtaskCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    description: str = ""
    priority: Priority = Priority.MEDIUM
    acceptance_criteria: List[str] = Field(
        default_factory=list, description="Verifiable conditions that define when the subtask is done."
    )
    depends_on: List[int] = Field(
        default_factory=list, description="IDs of subtasks (same task) that must be DONE before this one starts."
    )


class SubtaskUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=300)
    description: Optional[str] = None
    priority: Optional[Priority] = None
    acceptance_criteria: Optional[List[str]] = None
    depends_on: Optional[List[int]] = None


class StatusChange(BaseModel):
    status: SubtaskStatus = Field(
        ...,
        description=(
            "New status. Agents may set IN_PROGRESS, BLOCKED, IN_REVIEW or TODO. "
            "DONE is rejected here: it requires human approval via POST /api/subtasks/{id}/approve. "
            "IN_PROGRESS is rejected while any dependency is not DONE. "
            "IN_REVIEW runs the verify command of the task's repos and is rejected if it fails."
        ),
    )
    reason: Optional[str] = Field(None, description="Required when status is BLOCKED.")


class NoteCreate(BaseModel):
    content: str = Field(..., min_length=1, description="What was done, found or decided.")
    author: str = Field("agent", description="'agent' or 'human'.")


class ReviewFeedback(BaseModel):
    content: str = Field(min_length=1, max_length=5000, pattern=r"\S")


class ReviewAnchor(BaseModel):
    repo_id: int
    path: str
    revision: str
    side: Literal["old", "new"]
    line: int = Field(ge=1)


class ReviewComment(ReviewFeedback):
    anchor: ReviewAnchor


class NoteOut(ORM):
    id: int
    subtask_id: int
    author: str
    content: str
    review_anchor: Optional[ReviewAnchor] = None
    created_at: datetime


TASK_NOTE_KINDS = ("note", "decision", "achieved", "discarded")


class TaskNoteIn(BaseModel):
    kind: str = Field("note", description="One of: " + ", ".join(TASK_NOTE_KINDS))
    content: str = Field(..., min_length=1, max_length=20000)
    author: str = Field("human", max_length=20)


class TaskNoteUpdate(BaseModel):
    kind: Optional[str] = None
    content: Optional[str] = Field(None, min_length=1, max_length=20000)


class TaskNoteOut(ORM):
    id: int
    task_id: int
    kind: str
    content: str
    author: str
    created_at: datetime
    updated_at: datetime


class SubtaskOut(ORM):
    id: int
    task_id: int
    title: str
    description: str
    status: SubtaskStatus
    priority: Priority
    acceptance_criteria: List[str]
    depends_on: List[int]
    blocked_reason: Optional[str]
    approved_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class SubtaskDetail(SubtaskOut):
    notes: List[NoteOut]


class Board(BaseModel):
    task_id: int
    columns: Dict[SubtaskStatus, List[SubtaskOut]]
    ready_subtask_ids: List[int] = Field(
        ..., description="TODO subtasks whose dependencies are all DONE, ordered by priority: pick the first."
    )


class ActivityEvent(BaseModel):
    id: str
    category: Literal["command", "note", "doc", "subtask", "session", "checkpoint", "review", "task", "autopilot"]
    kind: str
    timestamp: datetime
    actor: Optional[str] = None
    title: str
    detail: str = ""
    status: Optional[str] = None
    task_id: Optional[int] = None
    task_title: Optional[str] = None
    subtask_id: Optional[int] = None
    doc_name: Optional[str] = None
    repo_name: Optional[str] = None
    duration_ms: Optional[int] = None
    meta: Optional[dict] = None


class LearningProposal(BaseModel):
    id: str
    source: Literal["verify_failure", "decision", "discarded", "review", "ai_finding", "blocker"]
    target: Literal["guide", "project_context"]
    title: str
    content: str
    evidence: str


class LearningApplyIn(BaseModel):
    target: Literal["guide", "project_context"]
    title: str = Field(..., min_length=1, max_length=200)
    content: str = Field(..., min_length=1, max_length=50000)
    scope: Literal["project", "global"] = "project"


class LearningApplyOut(BaseModel):
    target: Literal["guide", "project_context"]
    guide_id: Optional[int] = None
    message: str
