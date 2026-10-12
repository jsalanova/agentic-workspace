from datetime import datetime
from typing import Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.modules.kanban.models import Priority, ProjectStatus, TaskStatus


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- Projects ----------
class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200, description="Unique project (epic) name.")
    description: str = Field("", description="Short description of the project goal.")
    context_md: str = Field("", description="Project-specific context in Markdown.")


class ProjectUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    status: Optional[ProjectStatus] = Field(None, description="Use ARCHIVED to hide a finished project.")


class ProjectOut(ORM):
    id: int
    name: str
    description: str
    status: ProjectStatus
    created_at: datetime
    updated_at: datetime


class ProjectDetail(ProjectOut):
    context_md: str
    task_counts: Dict[str, int] = Field(..., description="Number of tasks per status.")


class ContextBody(BaseModel):
    content: str = Field(..., description="Markdown content.")


class ContextOut(BaseModel):
    content: str


class AgentContext(BaseModel):
    """Combined context the agent should read before working on a project."""

    global_context: str
    project_context: str
    combined: str = Field(..., description="Global + project context, ready to paste into a prompt.")


# ---------- Tasks ----------
class TaskCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    description: str = ""
    priority: Priority = Priority.MEDIUM
    acceptance_criteria: List[str] = Field(
        default_factory=list, description="Verifiable conditions that define when the task is done."
    )
    depends_on: List[int] = Field(
        default_factory=list, description="IDs of tasks (same project) that must be DONE before this one starts."
    )
    branch: Optional[str] = Field(None, description="Git branch associated with the task.")


class TaskUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=300)
    description: Optional[str] = None
    priority: Optional[Priority] = None
    acceptance_criteria: Optional[List[str]] = None
    depends_on: Optional[List[int]] = None
    branch: Optional[str] = None


class StatusChange(BaseModel):
    status: TaskStatus = Field(
        ...,
        description=(
            "New status. Agents may set IN_PROGRESS, BLOCKED, IN_REVIEW or TODO. "
            "DONE is rejected here: it requires human approval via POST /api/tasks/{id}/approve. "
            "IN_PROGRESS is rejected while any dependency is not DONE."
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


class TaskOut(ORM):
    id: int
    project_id: int
    title: str
    description: str
    status: TaskStatus
    priority: Priority
    acceptance_criteria: List[str]
    depends_on: List[int]
    branch: Optional[str]
    base_branch: Optional[str]
    blocked_reason: Optional[str]
    created_at: datetime
    updated_at: datetime


class TaskDetail(TaskOut):
    notes: List[NoteOut]


class Board(BaseModel):
    project_id: int
    columns: Dict[TaskStatus, List[TaskOut]]
    ready_task_ids: List[int] = Field(
        ..., description="TODO tasks whose dependencies are all DONE, ordered by priority: pick the first."
    )
