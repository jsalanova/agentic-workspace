from datetime import datetime
from typing import Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.modules.kanban.models import EpicStatus, Priority, ProjectStatus, TaskStatus
from app.modules.repos.schemas import RepoOut


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- Context ----------
class ContextBody(BaseModel):
    content: str = Field(..., description="Markdown content.")


class ContextOut(BaseModel):
    content: str


class AgentContext(BaseModel):
    """Everything an agent should read before working on an epic."""

    global_context: str
    project_context: str
    epic_title: str
    epic_description: str
    repos: List[RepoOut] = Field(..., description="Repos the epic may touch. The first is the project's primary repo.")
    combined: str = Field(..., description="All of the above as one Markdown document, ready to paste into a prompt.")


# ---------- Projects ----------
class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200, description="Unique project name.")
    description: str = ""
    repo_id: int = Field(..., description="Primary repo of the project (from GET /api/repos).")
    context_md: str = Field("", description="Project-wide context in Markdown.")


class ProjectUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    status: Optional[ProjectStatus] = Field(None, description="Use ARCHIVED to hide a finished project.")
    repo_id: Optional[int] = None


class ProjectOut(ORM):
    id: int
    name: str
    description: str
    status: ProjectStatus
    repo_id: int
    repo: RepoOut
    created_at: datetime
    updated_at: datetime


class ProjectDetail(ProjectOut):
    context_md: str
    epic_counts: Dict[str, int] = Field(..., description="Number of epics per status.")


# ---------- Epics ----------
class EpicCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    description: str = Field("", description="Requirements / scope of the epic.")
    priority: Priority = Priority.MEDIUM
    repo_ids: List[int] = Field(
        default_factory=list, description="EXTRA repos this epic touches (the project's repo is always included)."
    )
    branch_name: Optional[str] = Field(
        None, max_length=200, description="Git branch to use for this epic. Empty = auto-generated `epic-<id>-<slug>`."
    )


class EpicUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=300)
    description: Optional[str] = None
    priority: Optional[Priority] = None
    repo_ids: Optional[List[int]] = None
    branch_name: Optional[str] = Field(
        None, max_length=200, description="Custom git branch; empty string clears it. Locked once the branch is created."
    )


class EpicStatusChange(BaseModel):
    status: EpicStatus = Field(
        ..., description="DONE is rejected while any task of the epic is not DONE."
    )


class EpicArchive(BaseModel):
    archived: bool = True


class EpicOut(ORM):
    id: int
    project_id: int
    title: str
    description: str
    status: EpicStatus
    archived: bool = False
    priority: Priority
    branch_name: Optional[str] = None
    repo_ids: List[int]
    task_counts: Dict[str, int]
    created_at: datetime
    updated_at: datetime

    @field_validator("archived", mode="before")
    @classmethod
    def _null_is_false(cls, v):
        return bool(v)


class EpicDetail(EpicOut):
    repos: List[RepoOut] = Field(..., description="All repos of the epic; first is the project's primary repo.")


class EpicBoard(BaseModel):
    project_id: int
    columns: Dict[EpicStatus, List[EpicOut]]
    archived_count: int = Field(0, description="Number of archived epics of the project (not in `columns` unless asked).")


# ---------- Tasks ----------
class TaskCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    description: str = ""
    priority: Priority = Priority.MEDIUM
    acceptance_criteria: List[str] = Field(
        default_factory=list, description="Verifiable conditions that define when the task is done."
    )
    depends_on: List[int] = Field(
        default_factory=list, description="IDs of tasks (same epic) that must be DONE before this one starts."
    )


class TaskUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=300)
    description: Optional[str] = None
    priority: Optional[Priority] = None
    acceptance_criteria: Optional[List[str]] = None
    depends_on: Optional[List[int]] = None


class StatusChange(BaseModel):
    status: TaskStatus = Field(
        ...,
        description=(
            "New status. Agents may set IN_PROGRESS, BLOCKED, IN_REVIEW or TODO. "
            "DONE is rejected here: it requires human approval via POST /api/tasks/{id}/approve. "
            "IN_PROGRESS is rejected while any dependency is not DONE. "
            "IN_REVIEW runs the verify command of the epic's repos and is rejected if it fails."
        ),
    )
    reason: Optional[str] = Field(None, description="Required when status is BLOCKED.")


class NoteCreate(BaseModel):
    content: str = Field(..., min_length=1, description="What was done, found or decided.")
    author: str = Field("agent", description="'agent' or 'human'.")


class NoteOut(ORM):
    id: int
    task_id: int
    author: str
    content: str
    created_at: datetime


EPIC_NOTE_KINDS = ("note", "decision", "achieved", "discarded")


class EpicNoteIn(BaseModel):
    kind: str = Field("note", description="One of: " + ", ".join(EPIC_NOTE_KINDS))
    content: str = Field(..., min_length=1, max_length=20000)
    author: str = Field("human", max_length=20)


class EpicNoteUpdate(BaseModel):
    kind: Optional[str] = None
    content: Optional[str] = Field(None, min_length=1, max_length=20000)


class EpicNoteOut(ORM):
    id: int
    epic_id: int
    kind: str
    content: str
    author: str
    created_at: datetime
    updated_at: datetime


class TaskOut(ORM):
    id: int
    epic_id: int
    title: str
    description: str
    status: TaskStatus
    priority: Priority
    acceptance_criteria: List[str]
    depends_on: List[int]
    blocked_reason: Optional[str]
    created_at: datetime
    updated_at: datetime


class TaskDetail(TaskOut):
    notes: List[NoteOut]


class Board(BaseModel):
    epic_id: int
    columns: Dict[TaskStatus, List[TaskOut]]
    ready_task_ids: List[int] = Field(
        ..., description="TODO tasks whose dependencies are all DONE, ordered by priority: pick the first."
    )
