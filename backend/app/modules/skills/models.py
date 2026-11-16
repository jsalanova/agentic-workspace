from datetime import datetime
from typing import List

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class Skill(Base):
    """Reusable instructions in the Agent Skills format: a SKILL.md body plus optional reference files."""

    __tablename__ = "skills"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(64), unique=True)
    description: Mapped[str] = mapped_column(Text, default="")
    body: Mapped[str] = mapped_column(Text, default="")
    source: Mapped[str] = mapped_column(String(500), default="manual")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())

    files: Mapped[List["SkillFile"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin", order_by="SkillFile.path"
    )

    @property
    def file_count(self) -> int:
        return len(self.files)

    @property
    def file_paths(self) -> List[str]:
        return [f.path for f in self.files]


class SkillFile(Base):
    """A supporting document of a skill (e.g. references/tdd.md), loaded on demand by the agent."""

    __tablename__ = "skill_files"
    __table_args__ = (UniqueConstraint("skill_id", "path"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    skill_id: Mapped[int] = mapped_column(ForeignKey("skills.id", ondelete="CASCADE"), index=True)
    path: Mapped[str] = mapped_column(String(300))
    content: Mapped[str] = mapped_column(Text, default="", deferred=True)


class ProjectSkillDisabled(Base):
    """Skills are available in every project unless a row here switches them off for that project."""

    __tablename__ = "project_skill_disabled"

    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    skill_id: Mapped[int] = mapped_column(ForeignKey("skills.id", ondelete="CASCADE"), primary_key=True)


class TaskSkill(Base):
    __tablename__ = "task_skills"

    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    skill_id: Mapped[int] = mapped_column(ForeignKey("skills.id", ondelete="CASCADE"), primary_key=True)


class SubtaskSkill(Base):
    """Skills set on a subtask replace the task's skills for that subtask."""

    __tablename__ = "subtask_skills"

    subtask_id: Mapped[int] = mapped_column(ForeignKey("subtasks.id", ondelete="CASCADE"), primary_key=True)
    skill_id: Mapped[int] = mapped_column(ForeignKey("skills.id", ondelete="CASCADE"), primary_key=True)
