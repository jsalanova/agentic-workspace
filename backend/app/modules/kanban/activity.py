"""Unified chronological activity feed for a task or project.

Aggregates events across tasks, subtasks, notes, docs, git/verify commands,
checkpoints, terminal sessions, and AI reviews without adding redundant log tables.
"""
from datetime import datetime
from typing import Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.docs.models import TaskDoc
from app.modules.kanban import schemas
from app.modules.kanban.models import Project, Subtask, SubtaskNote, Task, TaskNote
from app.modules.repos.models import Repo
from app.modules.workspace.models import AIReview, AgentHandoff, Checkpoint, CommandRun, TerminalSession


def _snippet(text: Optional[str], max_len: int = 220) -> str:
    if not text:
        return ""
    clean = " ".join(str(text).strip().split())
    return clean if len(clean) <= max_len else clean[: max_len - 1].rstrip() + "…"


def _tail_snippet(text: Optional[str], max_len: int = 240) -> str:
    if not text:
        return ""
    lines = [ln.strip() for ln in str(text).splitlines() if ln.strip()]
    if not lines:
        return ""
    joined = " · ".join(lines[-2:])
    return joined if len(joined) <= max_len else "…" + joined[-(max_len - 1):]


def _command_title(run: CommandRun) -> str:
    cmd = (run.command or "").strip()
    if run.kind == "verify":
        return "Verification passed" if run.exit_code == 0 else "Verification failed (exit {})".format(run.exit_code)
    if cmd.startswith("git commit"):
        return "Git commit"
    if "checkout" in cmd or "branch" in cmd:
        return "Git branch operation"
    short = cmd if len(cmd) <= 72 else cmd[:71] + "…"
    return "Command: {}".format(short) if short else "Command run"


def _collect_events(
    db: Session,
    project_id: int,
    tasks: List[Task],
    task_id_filter: Optional[int] = None,
) -> List[schemas.ActivityEvent]:
    events: List[schemas.ActivityEvent] = []
    task_map: Dict[int, Task] = {t.id: t for t in tasks}
    task_ids = list(task_map.keys())
    repo_map: Dict[int, str] = {r.id: r.name for r in db.scalars(select(Repo))}

    for t in tasks:
        if t.created_at:
            events.append(schemas.ActivityEvent(
                id="task-created-{}".format(t.id),
                category="task",
                kind="task_created",
                timestamp=t.created_at,
                actor="human",
                title="Task created: {}".format(t.title),
                detail=_snippet(t.description),
                status=t.status.value,
                task_id=t.id,
                task_title=t.title,
            ))
        if t.done_at:
            events.append(schemas.ActivityEvent(
                id="task-done-{}".format(t.id),
                category="task",
                kind="task_done",
                timestamp=t.done_at,
                actor="human",
                title="Task completed: {}".format(t.title),
                detail="",
                status="DONE",
                task_id=t.id,
                task_title=t.title,
            ))

    if not task_ids:
        return events

    # Subtasks
    subtasks = list(db.scalars(select(Subtask).where(Subtask.task_id.in_(task_ids))))
    subtask_map: Dict[int, Subtask] = {s.id: s for s in subtasks}
    for s in subtasks:
        t = task_map[s.task_id]
        ts = s.updated_at or s.created_at
        if not ts:
            continue
        status_label = s.status.value.replace("_", " ").lower()
        events.append(schemas.ActivityEvent(
            id="subtask-{}".format(s.id),
            category="subtask",
            kind=s.status.value.lower(),
            timestamp=ts,
            actor=None,
            title="Subtask #{} ({}) — {}".format(s.id, status_label, s.title),
            detail=_snippet(s.blocked_reason or s.description),
            status=s.status.value,
            task_id=t.id,
            task_title=t.title,
            subtask_id=s.id,
        ))

    # Subtask notes (execution log & review comments)
    if subtask_map:
        s_notes = list(db.scalars(select(SubtaskNote).where(SubtaskNote.subtask_id.in_(list(subtask_map.keys())))))
        for n in s_notes:
            s = subtask_map.get(n.subtask_id)
            if not s or not n.created_at:
                continue
            t = task_map[s.task_id]
            is_review = bool(n.review_anchor)
            title = (
                "Review comment on {} (L{})".format(n.review_anchor.get("path", "file"), n.review_anchor.get("line", ""))
                if is_review
                else "Subtask #{} note — {}".format(s.id, s.title)
            )
            raw_content = n.content or ""
            if is_review and raw_content.startswith("Review · ") and "\n" in raw_content:
                raw_content = raw_content.split("\n", 1)[1]
            events.append(schemas.ActivityEvent(
                id="subtask-note-{}".format(n.id),
                category="note",
                kind="review_comment" if is_review else "subtask_note",
                timestamp=n.created_at,
                actor=n.author or "agent",
                title=title,
                detail=_snippet(raw_content, 280),
                status="warn" if n.content.startswith("Changes requested:") else "info",
                task_id=t.id,
                task_title=t.title,
                subtask_id=s.id,
            ))

    # Task journal notes
    t_notes = list(db.scalars(select(TaskNote).where(TaskNote.task_id.in_(task_ids))))
    for n in t_notes:
        t = task_map[n.task_id]
        ts = n.created_at or n.updated_at
        if not ts:
            continue
        kind_label = (n.kind or "note").capitalize()
        status = "ok" if n.kind == "achieved" else "warn" if n.kind == "discarded" else "info"
        events.append(schemas.ActivityEvent(
            id="task-note-{}".format(n.id),
            category="note",
            kind=n.kind or "note",
            timestamp=ts,
            actor=n.author or "human",
            title="Journal · {}".format(kind_label),
            detail=_snippet(n.content, 280),
            status=status,
            task_id=t.id,
            task_title=t.title,
        ))

    # Task docs
    docs = list(db.scalars(select(TaskDoc).where(TaskDoc.task_id.in_(task_ids))))
    for d in docs:
        t = task_map[d.task_id]
        ts = d.updated_at or d.created_at
        if not ts:
            continue
        first_line = next((ln.lstrip("# ").strip() for ln in (d.content or "").splitlines() if ln.strip()), "")
        events.append(schemas.ActivityEvent(
            id="doc-{}".format(d.id),
            category="doc",
            kind="doc",
            timestamp=ts,
            actor=d.updated_by or "human",
            title="Document updated: {}".format(d.name),
            detail=_snippet(first_line or "{} chars".format(len(d.content or ""))),
            status="info",
            task_id=t.id,
            task_title=t.title,
            doc_name=d.name,
        ))

    # Command runs (git commits, branches, verify)
    cmd_q = select(CommandRun).where(CommandRun.project_id == project_id)
    if task_id_filter is not None:
        cmd_q = cmd_q.where(CommandRun.task_id == task_id_filter)
    runs = list(db.scalars(cmd_q))
    for r in runs:
        if not r.created_at:
            continue
        t = task_map.get(r.task_id) if r.task_id else None
        events.append(schemas.ActivityEvent(
            id="cmd-{}".format(r.id),
            category="command",
            kind=r.kind or "git",
            timestamp=r.created_at,
            actor="system" if r.kind == "verify" else "agent",
            title=_command_title(r),
            detail=_tail_snippet(r.output) if r.exit_code != 0 else _snippet(r.command, 180),
            status="ok" if r.exit_code == 0 else "fail",
            task_id=r.task_id,
            task_title=t.title if t else None,
            subtask_id=r.subtask_id,
            repo_name=repo_map.get(r.repo_id) if r.repo_id else None,
            duration_ms=r.duration_ms,
            meta={"exit_code": r.exit_code, "command": r.command},
        ))

    # Checkpoints
    checkpoints = list(db.scalars(select(Checkpoint).where(Checkpoint.task_id.in_(task_ids))))
    for cp in checkpoints:
        t = task_map[cp.task_id]
        if not cp.created_at:
            continue
        events.append(schemas.ActivityEvent(
            id="checkpoint-{}".format(cp.id),
            category="checkpoint",
            kind="checkpoint",
            timestamp=cp.created_at,
            actor=cp.agent or cp.source or "human",
            title="Checkpoint: {}".format(cp.name),
            detail=_snippet(cp.description),
            status="ok",
            task_id=t.id,
            task_title=t.title,
        ))

    # Terminal sessions
    sessions = list(db.scalars(select(TerminalSession).where(TerminalSession.task_id.in_(task_ids))))
    for s in sessions:
        t = task_map[s.task_id]
        ts = s.last_opened_at or s.created_at
        if not ts:
            continue
        parts = []
        if s.model:
            parts.append(s.model)
        if s.focus:
            parts.append("focus: {}".format(s.focus))
        if s.usage_aic:
            parts.append("{:.2f} AIC".format(s.usage_aic))
        elif s.usage_requests:
            parts.append("{} req".format(s.usage_requests))
        events.append(schemas.ActivityEvent(
            id="session-{}".format(s.id),
            category="session",
            kind="session",
            timestamp=ts,
            actor=s.cli or "agent",
            title="{} session ({})".format((s.mode or "agent").capitalize(), s.cli or "cli"),
            detail=" · ".join(parts) or s.title,
            status="info",
            task_id=t.id,
            task_title=t.title,
            meta={"cli": s.cli, "mode": s.mode, "model": s.model},
        ))

    # AI Reviews
    reviews = list(db.scalars(select(AIReview).where(AIReview.task_id.in_(task_ids))))
    for rv in reviews:
        t = task_map[rv.task_id]
        if not rv.created_at:
            continue
        n_findings = len(rv.findings or [])
        events.append(schemas.ActivityEvent(
            id="review-{}-{}".format(rv.task_id, rv.report_id),
            category="review",
            kind="ai_review",
            timestamp=rv.created_at,
            actor="reviewer",
            title="AI review published ({} {})".format(n_findings, "finding" if n_findings == 1 else "findings"),
            detail="Partial diff review" if rv.partial else "Full diff review",
            status="warn" if n_findings > 0 else "ok",
            task_id=t.id,
            task_title=t.title,
        ))

    # Autopilot handoffs
    handoffs = list(db.scalars(select(AgentHandoff).where(AgentHandoff.task_id.in_(task_ids))))
    for h in handoffs:
        t = task_map[h.task_id]
        if not h.created_at:
            continue
        actor = h.from_role
        if h.cli:
            actor = "{} ({}{})".format(h.from_role, h.cli, "/" + h.model if h.model else "")
        st = "ok" if h.verdict in ("approve", "completed", "verify_passed") else (
            "warn" if h.verdict in ("request_changes", "escalate_human", "paused") else (
                "fail" if h.verdict in ("verify_failed", "stopped") else "info"
            )
        )
        events.append(schemas.ActivityEvent(
            id="handoff-{}".format(h.id),
            category="autopilot",
            kind=h.verdict,
            timestamp=h.created_at,
            actor=actor,
            title="Autopilot {} → {} · {}".format(h.from_role, h.to_role, h.verdict.replace("_", " ")),
            detail=_snippet(h.summary),
            status=st,
            task_id=t.id,
            task_title=t.title,
            subtask_id=h.subtask_id,
            meta={"round": h.round, "cli": h.cli, "model": h.model, "account": h.account},
        ))

    events.sort(key=lambda e: e.timestamp or datetime.min, reverse=True)
    return events


def task_activity(db: Session, task: Task, limit: int = 120) -> List[schemas.ActivityEvent]:
    return _collect_events(db, task.project_id, [task], task_id_filter=task.id)[:limit]


def project_activity(db: Session, project: Project, limit: int = 120) -> List[schemas.ActivityEvent]:
    return _collect_events(db, project.id, list(project.tasks), task_id_filter=None)[:limit]
