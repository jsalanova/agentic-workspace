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


class EpicStatus(str, enum.Enum):
    TODO = "TODO"
    IN_PROGRESS = "IN_PROGRESS"
    DONE = "DONE"


class TaskStatus(str, enum.Enum):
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
    """A project is backed by one (primary) repo and contains a board of epics."""

    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200), unique=True)
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[ProjectStatus] = mapped_column(Enum(ProjectStatus), default=ProjectStatus.ACTIVE)
    context_md: Mapped[str] = mapped_column(Text, default="")
    repo_id: Mapped[int] = mapped_column(ForeignKey("repos.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())

    repo: Mapped[Repo] = relationship(lazy="joined")
    epics: Mapped[List["Epic"]] = relationship(back_populates="project", cascade="all, delete-orphan")


class EpicRepo(Base):
    """Extra repos an epic may touch, besides the project's primary repo."""

    __tablename__ = "epic_repos"

    epic_id: Mapped[int] = mapped_column(ForeignKey("epics.id", ondelete="CASCADE"), primary_key=True)
    repo_id: Mapped[int] = mapped_column(ForeignKey("repos.id"), primary_key=True)


class Epic(Base):
    """A feature-sized unit of work (a 'card' on the project board) with its own task board."""

    __tablename__ = "epics"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(300))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[EpicStatus] = mapped_column(Enum(EpicStatus), default=EpicStatus.TODO)
    priority: Mapped[Priority] = mapped_column(Enum(Priority), default=Priority.MEDIUM)
    archived: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True, default=False)  # NULL = not archived
    branch_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)  # NULL = auto-generated name
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())

    project: Mapped[Project] = relationship(back_populates="epics")
    tasks: Mapped[List["Task"]] = relationship(
        back_populates="epic", cascade="all, delete-orphan", order_by="Task.id"
    )
    repo_links: Mapped[List[EpicRepo]] = relationship(cascade="all, delete-orphan", lazy="selectin")
    journal: Mapped[List["EpicNote"]] = relationship(
        cascade="all, delete-orphan", order_by="EpicNote.id", lazy="select"
    )

    @property
    def repo_ids(self) -> List[int]:
        return sorted(link.repo_id for link in self.repo_links)

    @property
    def task_counts(self) -> dict:
        counts = {s.value: 0 for s in TaskStatus}
        for t in self.tasks:
            counts[t.status.value] += 1
        return counts


class TaskDependency(Base):
    __tablename__ = "task_dependencies"

    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    depends_on_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)


class Task(Base):
    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    epic_id: Mapped[int] = mapped_column(ForeignKey("epics.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(300))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[TaskStatus] = mapped_column(Enum(TaskStatus), default=TaskStatus.TODO)
    priority: Mapped[Priority] = mapped_column(Enum(Priority), default=Priority.MEDIUM)
    acceptance_criteria: Mapped[list] = mapped_column(JSON, default=list)
    blocked_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())

    epic: Mapped[Epic] = relationship(back_populates="tasks")
    notes: Mapped[List["TaskNote"]] = relationship(
        back_populates="task", cascade="all, delete-orphan", order_by="TaskNote.id"
    )
    dependencies: Mapped[List["TaskDependency"]] = relationship(
        foreign_keys=[TaskDependency.task_id], cascade="all, delete-orphan", lazy="selectin"
    )

    @property
    def depends_on(self) -> List[int]:
        return sorted(d.depends_on_id for d in self.dependencies)


class TaskNote(Base):
    __tablename__ = "task_notes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    author: Mapped[str] = mapped_column(String(100), default="agent")
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    task: Mapped[Task] = relationship(back_populates="notes")


class EpicNote(Base):
    """Journal entry of an epic: what was decided, achieved or discarded. Shown to agents in `aw context`."""

    __tablename__ = "epic_notes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    epic_id: Mapped[int] = mapped_column(ForeignKey("epics.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20), default="note")
    content: Mapped[str] = mapped_column(Text)
    author: Mapped[str] = mapped_column(String(20), default="human")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())
