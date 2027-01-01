import enum
from datetime import datetime
from typing import List, Optional

from sqlalchemy import JSON, Boolean, DateTime, Enum, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.modules.repos.models import Repo


class ProjectStatus(str, enum.Enum):
    ACTIVE = "ACTIVE"
    ARCHIVED = "ARCHIVED"


class TaskStatus(str, enum.Enum):
    TODO = "TODO"
    IN_PROGRESS = "IN_PROGRESS"
    DONE = "DONE"


class SubtaskStatus(str, enum.Enum):
    TODO = "TODO"
    IN_PROGRESS = "IN_PROGRESS"
    BLOCKED = "BLOCKED"
    IN_REVIEW = "IN_REVIEW"
    DONE = "DONE"


class Priority(str, enum.Enum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


class Setting(Base):
    """Key/value store; holds the global workspace context under key 'global_context'."""

    __tablename__ = "settings"
    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    value: Mapped[str] = mapped_column(Text, default="")


class Project(Base):
    """A project is backed by one (primary) repo and contains a board of tasks."""

    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200), unique=True)
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[ProjectStatus] = mapped_column(Enum(ProjectStatus), default=ProjectStatus.ACTIVE)
    context_md: Mapped[str] = mapped_column(Text, default="")
    quality_rules: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    default_template_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("task_templates.id", ondelete="SET NULL"), nullable=True
    )
    use_worktrees: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True, default=False)
    repo_id: Mapped[int] = mapped_column(ForeignKey("repos.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())

    repo: Mapped[Repo] = relationship(lazy="joined")
    tasks: Mapped[List["Task"]] = relationship(back_populates="project", cascade="all, delete-orphan")


class TaskRepo(Base):
    """Extra repos a task may touch, besides the project's primary repo."""

    __tablename__ = "task_repos"

    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    repo_id: Mapped[int] = mapped_column(ForeignKey("repos.id"), primary_key=True)


class Task(Base):
    """A feature-sized unit of work (a 'card' on the project board) with its own subtask board."""

    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    epic_id: Mapped[Optional[int]] = mapped_column(ForeignKey("epics.id", ondelete="SET NULL"), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(300))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[TaskStatus] = mapped_column(Enum(TaskStatus), default=TaskStatus.TODO)
    priority: Mapped[Priority] = mapped_column(Enum(Priority), default=Priority.MEDIUM)
    archived: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True, default=False)  # NULL = not archived
    done_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)  # when it entered DONE (auto-archive clock)
    branch_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)  # NULL = auto-generated name
    agent_overrides: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)  # per-role {cli, account, model, effort, max_credits}
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())

    project: Mapped[Project] = relationship(back_populates="tasks")
    subtasks: Mapped[List["Subtask"]] = relationship(
        back_populates="task", cascade="all, delete-orphan", order_by="Subtask.id"
    )
    repo_links: Mapped[List[TaskRepo]] = relationship(cascade="all, delete-orphan", lazy="selectin")
    journal: Mapped[List["TaskNote"]] = relationship(
        cascade="all, delete-orphan", order_by="TaskNote.id", lazy="select"
    )

    @property
    def repo_ids(self) -> List[int]:
        return sorted(link.repo_id for link in self.repo_links)

    @property
    def subtask_counts(self) -> dict:
        counts = {s.value: 0 for s in SubtaskStatus}
        for t in self.subtasks:
            counts[t.status.value] += 1
        return counts


class SubtaskDependency(Base):
    __tablename__ = "subtask_dependencies"

    subtask_id: Mapped[int] = mapped_column(ForeignKey("subtasks.id", ondelete="CASCADE"), primary_key=True)
    depends_on_id: Mapped[int] = mapped_column(ForeignKey("subtasks.id", ondelete="CASCADE"), primary_key=True)


class Subtask(Base):
    __tablename__ = "subtasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(300))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[SubtaskStatus] = mapped_column(Enum(SubtaskStatus), default=SubtaskStatus.TODO)
    priority: Mapped[Priority] = mapped_column(Enum(Priority), default=Priority.MEDIUM)
    acceptance_criteria: Mapped[list] = mapped_column(JSON, default=list)
    blocked_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    approved_by: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)  # 'human' | 'agent:<cli>/<model>'
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())

    task: Mapped[Task] = relationship(back_populates="subtasks")
    notes: Mapped[List["SubtaskNote"]] = relationship(
        back_populates="subtask", cascade="all, delete-orphan", order_by="SubtaskNote.id"
    )
    dependencies: Mapped[List["SubtaskDependency"]] = relationship(
        foreign_keys=[SubtaskDependency.subtask_id], cascade="all, delete-orphan", lazy="selectin"
    )

    @property
    def depends_on(self) -> List[int]:
        return sorted(d.depends_on_id for d in self.dependencies)


class SubtaskNote(Base):
    __tablename__ = "subtask_notes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    subtask_id: Mapped[int] = mapped_column(ForeignKey("subtasks.id", ondelete="CASCADE"), index=True)
    author: Mapped[str] = mapped_column(String(100), default="agent")
    content: Mapped[str] = mapped_column(Text)
    review_anchor: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    subtask: Mapped[Subtask] = relationship(back_populates="notes")


class TaskNote(Base):
    """Journal entry of a task: what was decided, achieved or discarded. Shown to agents in `aw context`."""

    __tablename__ = "task_notes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20), default="note")
    content: Mapped[str] = mapped_column(Text)
    author: Mapped[str] = mapped_column(String(20), default="human")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())
