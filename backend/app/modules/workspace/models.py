from datetime import datetime
from typing import Optional

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class EpicBranch(Base):
    """One git branch per (epic, repo): all tasks of the epic commit there."""

    __tablename__ = "epic_branches"

    epic_id: Mapped[int] = mapped_column(ForeignKey("epics.id", ondelete="CASCADE"), primary_key=True)
    repo_id: Mapped[int] = mapped_column(ForeignKey("repos.id"), primary_key=True)
    branch: Mapped[str] = mapped_column(String(200))
    base_branch: Mapped[str] = mapped_column(String(200))


class TerminalSession(Base):
    """An agent terminal opened for an epic; `cli_session` is the id of the CLI's own conversation, so it can be reopened."""

    __tablename__ = "terminal_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    epic_id: Mapped[int] = mapped_column(ForeignKey("epics.id", ondelete="CASCADE"), index=True)
    key: Mapped[str] = mapped_column(String(40), index=True)  # tmux session key (reused by Restart, so not unique)
    cli_session: Mapped[str] = mapped_column(String(64), unique=True)
    cli: Mapped[str] = mapped_column(String(20))
    mode: Mapped[str] = mapped_column(String(20))
    focus: Mapped[str] = mapped_column(String(64), default="")
    title: Mapped[str] = mapped_column(String(300), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    last_opened_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class CommandRun(Base):
    """Audit log of everything executed on behalf of a project (git operations, verification)."""

    __tablename__ = "command_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    epic_id: Mapped[Optional[int]] = mapped_column(ForeignKey("epics.id", ondelete="SET NULL"), nullable=True, index=True)
    task_id: Mapped[Optional[int]] = mapped_column(ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True, index=True)
    repo_id: Mapped[Optional[int]] = mapped_column(ForeignKey("repos.id"), nullable=True)
    kind: Mapped[str] = mapped_column(String(20))  # 'git' | 'verify'
    command: Mapped[str] = mapped_column(Text)
    exit_code: Mapped[int] = mapped_column(Integer)
    output: Mapped[str] = mapped_column(Text, default="")
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
