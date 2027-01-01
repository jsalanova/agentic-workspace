from datetime import datetime
from typing import Optional

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class TaskBranch(Base):
    """One git branch per (task, repo): all subtasks of the task commit there."""

    __tablename__ = "task_branches"

    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    repo_id: Mapped[int] = mapped_column(ForeignKey("repos.id"), primary_key=True)
    branch: Mapped[str] = mapped_column(String(200))
    base_branch: Mapped[str] = mapped_column(String(200))
    worktree_path: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)


class Checkpoint(Base):
    __tablename__ = "checkpoints"

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(30))
    agent: Mapped[Optional[str]] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    repos: Mapped[list] = mapped_column(JSON)
    payload: Mapped[bytes] = mapped_column(deferred=True)


class AIReview(Base):
    """Latest published report per task. Decisions and subtask creation share a transaction."""

    __tablename__ = "ai_reviews"

    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True)
    report_id: Mapped[str] = mapped_column(String(32))
    diff_digest: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    findings: Mapped[list] = mapped_column(JSON)
    partial: Mapped[bool]
    created_at: Mapped[datetime] = mapped_column(DateTime)
    version: Mapped[int] = mapped_column(Integer)
    __mapper_args__ = {"version_id_col": version}


class TerminalSession(Base):
    """An agent terminal opened for a task; `cli_session` is the id of the CLI's own conversation, so it can be reopened."""

    __tablename__ = "terminal_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    key: Mapped[str] = mapped_column(String(40), index=True)  # tmux session key (reused by Restart, so not unique)
    cli_session: Mapped[str] = mapped_column(String(64), unique=True)
    cli: Mapped[str] = mapped_column(String(20))
    mode: Mapped[str] = mapped_column(String(20))
    focus: Mapped[str] = mapped_column(String(64), default="")
    title: Mapped[str] = mapped_column(String(300), default="")
    model: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)  # NULL = the CLI's default
    effort: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    max_credits: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    account: Mapped[Optional[str]] = mapped_column(String(100), nullable=True, index=True)  # GitHub login active when it was opened
    usage_aic: Mapped[float] = mapped_column(Float, default=0.0, server_default="0")  # AI credits, read from the CLI's session log
    usage_requests: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    usage_tokens: Mapped[int] = mapped_column(Integer, default=0, server_default="0")  # input + output
    usage_models: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)  # model -> {requests, tokens}
    usage_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    last_opened_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class ModeSetting(Base):
    """Default model options of an agent mode per CLI; terminals start with these unless overridden."""

    __tablename__ = "mode_settings"

    cli: Mapped[str] = mapped_column(String(20), primary_key=True, default="copilot")
    mode: Mapped[str] = mapped_column(String(20), primary_key=True)
    model: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)
    effort: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    max_credits: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)


class AccountQuota(Base):
    """Plan credits of a GitHub account, as last read from the Copilot CLI's /usage screen."""

    __tablename__ = "account_quotas"

    account: Mapped[str] = mapped_column(String(100), primary_key=True)
    used: Mapped[int] = mapped_column(Integer)
    limit: Mapped[int] = mapped_column(Integer)
    synced_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class CliQuota(Base):
    """Structured quota snapshot of a CLI provider (e.g. Antigravity `agy usage --json`)."""

    __tablename__ = "cli_quotas"

    cli: Mapped[str] = mapped_column(String(20), primary_key=True)
    payload: Mapped[dict] = mapped_column(JSON)
    synced_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class ModelOption(Base):
    """A model a CLI can use, as last synced from that CLI."""

    __tablename__ = "model_options"

    cli: Mapped[str] = mapped_column(String(20), primary_key=True)
    model_id: Mapped[str] = mapped_column(String(60), primary_key=True)
    label: Mapped[str] = mapped_column(String(100), default="")
    category: Mapped[str] = mapped_column(String(30), default="")
    position: Mapped[int] = mapped_column(Integer, default=0)
    synced_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class CommandRun(Base):
    """Audit log of everything executed on behalf of a project (git operations, verification)."""

    __tablename__ = "command_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    task_id: Mapped[Optional[int]] = mapped_column(ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True, index=True)
    subtask_id: Mapped[Optional[int]] = mapped_column(ForeignKey("subtasks.id", ondelete="SET NULL"), nullable=True, index=True)
    repo_id: Mapped[Optional[int]] = mapped_column(ForeignKey("repos.id"), nullable=True)
    kind: Mapped[str] = mapped_column(String(20))  # 'git' | 'verify'
    command: Mapped[str] = mapped_column(Text)
    worktree_digest: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    exit_code: Mapped[int] = mapped_column(Integer)
    output: Mapped[str] = mapped_column(Text, default="")
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class AutopilotRun(Base):
    """Autonomous multi-agent loop state for a task (Executor -> Verify -> Reviewer -> Human escalation)."""

    __tablename__ = "autopilot_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(24), default="running")  # running | paused | waiting_human | completed | stopped | failed
    auto_approve_slices: Mapped[bool] = mapped_column(default=True)
    max_rounds: Mapped[int] = mapped_column(Integer, default=2)
    current_subtask_id: Mapped[Optional[int]] = mapped_column(ForeignKey("subtasks.id", ondelete="SET NULL"), nullable=True)
    current_phase: Mapped[str] = mapped_column(String(24), default="executor")  # executor | verify | reviewer | human | done
    round: Mapped[int] = mapped_column(Integer, default=1)
    active_session_key: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    escalation_reason: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)  # reviewer_escalate | max_rounds | slice_approval | blocked | verify_failed | budget | session_ended
    escalation_question: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    escalation_context: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    human_answer: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    last_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class AgentHandoff(Base):
    """Structured message passed between roles (executor, verify, reviewer, human) during an Autopilot run."""

    __tablename__ = "agent_handoffs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("autopilot_runs.id", ondelete="CASCADE"), index=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    subtask_id: Mapped[Optional[int]] = mapped_column(ForeignKey("subtasks.id", ondelete="SET NULL"), nullable=True)
    round: Mapped[int] = mapped_column(Integer, default=1)
    from_role: Mapped[str] = mapped_column(String(24))  # executor | verify | reviewer | human | system
    to_role: Mapped[str] = mapped_column(String(24))    # verify | reviewer | executor | human | done
    verdict: Mapped[str] = mapped_column(String(32))    # ready_for_review | verify_passed | verify_failed | approve | request_changes | escalate_human | human_reply | paused | stopped
    summary: Mapped[str] = mapped_column(Text, default="")
    details: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    cli: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    account: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    model: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)
    session_key: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
