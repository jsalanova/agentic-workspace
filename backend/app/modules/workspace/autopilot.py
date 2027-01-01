"""Autonomous multi-agent delivery loop (Autopilot) + effective per-role/per-task agent profiles.

100% opt-in: tasks run manually unless an Autopilot run is explicitly started.
"""
from datetime import datetime, timezone
from typing import Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.kanban import service as kanban
from app.modules.kanban.models import Subtask, SubtaskNote, SubtaskStatus, Task, TaskStatus
from app.modules.kanban.service import Conflict, NotFound
from app.modules.workspace import schemas, service
from app.modules.workspace.models import AgentHandoff, AutopilotRun, ModeSetting

ACTIVE_STATUSES = ("running", "paused", "waiting_human")


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


# ---------- Effective Role Profiles (Global + Per-Task Overrides) ----------

def resolve_effective_profiles(
    db: Session,
    task: Optional[Task] = None,
    default_cli: Optional[str] = None,
) -> Dict[str, schemas.EffectiveRoleProfile]:
    routing = service.get_routing(db)
    all_settings: Dict[tuple, ModeSetting] = {
        (row.cli, row.mode): row for row in db.scalars(select(ModeSetting))
    }
    raw_overrides = (task.agent_overrides if task and isinstance(task.agent_overrides, dict) else {}) or {}
    fallback_cli = default_cli if default_cli in service.SYNCABLE_CLIS else None
    out: Dict[str, schemas.EffectiveRoleProfile] = {}
    for mode in schemas.AGENT_MODES:
        ov = raw_overrides.get(mode) if isinstance(raw_overrides.get(mode), dict) else {}
        cli = ov.get("cli") or routing.modes.get(mode) or None
        lookup_cli = cli or fallback_cli
        account = ov.get("account") or routing.accounts.get(mode) or None
        ms = all_settings.get((lookup_cli, mode)) if lookup_cli else None
        model = ov.get("model") or (ms.model if ms else None)
        effort = ov.get("effort") or (ms.effort if ms else None)
        max_credits = ov.get("max_credits") or (ms.max_credits if ms else None)
        has_ov = any(ov.get(k) for k in ("cli", "account", "model", "effort", "max_credits"))
        out[mode] = schemas.EffectiveRoleProfile(
            mode=mode,
            cli=cli,
            account=account,
            model=model,
            effort=effort,
            max_credits=max_credits,
            source="task" if has_ov else "global",
        )
    return out


def get_task_agent_config(db: Session, task: Task, default_cli: Optional[str] = None) -> schemas.TaskAgentConfigOut:
    raw = task.agent_overrides if isinstance(task.agent_overrides, dict) else {}
    overrides: Dict[str, schemas.AgentRoleOverride] = {}
    for mode in schemas.AGENT_MODES:
        item = raw.get(mode)
        if isinstance(item, dict):
            clean = {k: v for k, v in item.items() if v not in (None, "")}
            if clean:
                overrides[mode] = schemas.AgentRoleOverride(**clean)
    return schemas.TaskAgentConfigOut(
        task_id=task.id,
        overrides=overrides,
        effective=resolve_effective_profiles(db, task, default_cli=default_cli),
    )


def list_task_agent_configs(db: Session, default_cli: Optional[str] = None) -> List[dict]:
    """List non-archived tasks across active projects with their agent overrides and effective profiles."""
    from app.modules.kanban.models import Project, ProjectStatus
    rows = db.execute(
        select(Task, Project)
        .join(Project, Task.project_id == Project.id)
        .where(Project.status == ProjectStatus.ACTIVE)
        .order_by(Project.name.asc(), Task.updated_at.desc())
    ).all()
    out = []
    for t, p in rows:
        if t.archived:
            continue
        cfg = get_task_agent_config(db, t, default_cli=default_cli)
        out.append({
            "project_id": p.id,
            "project_name": p.name,
            "task_id": t.id,
            "task_title": t.title,
            "status": t.status.value,
            "has_overrides": bool(cfg.overrides),
            "overrides": {k: v.model_dump() for k, v in cfg.overrides.items()},
            "effective": {k: v.model_dump() for k, v in cfg.effective.items()},
        })
    return out


def put_task_agent_config(db: Session, task: Task, data: schemas.TaskAgentConfig) -> schemas.TaskAgentConfigOut:
    cleaned: Dict[str, dict] = {}
    for mode, ov in data.overrides.items():
        if mode not in schemas.AGENT_MODES:
            raise Conflict("Unknown mode '{}'".format(mode))
        d = {k: v for k, v in ov.model_dump().items() if v not in (None, "")}
        if d:
            cleaned[mode] = d
    task.agent_overrides = cleaned or None
    db.commit()
    return get_task_agent_config(db, task)


# ---------- Autopilot Run Helpers ----------

def latest_run(db: Session, task_id: int) -> Optional[AutopilotRun]:
    return db.scalar(
        select(AutopilotRun).where(AutopilotRun.task_id == task_id).order_by(AutopilotRun.id.desc()).limit(1)
    )


def active_run(db: Session, task_id: int) -> Optional[AutopilotRun]:
    return db.scalar(
        select(AutopilotRun)
        .where(AutopilotRun.task_id == task_id, AutopilotRun.status.in_(ACTIVE_STATUSES))
        .order_by(AutopilotRun.id.desc())
        .limit(1)
    )


def _serialize_run(db: Session, task: Task, run: AutopilotRun) -> schemas.AutopilotRunOut:
    subtasks = list(db.scalars(select(Subtask).where(Subtask.task_id == task.id)))
    done = sum(1 for s in subtasks if s.status == SubtaskStatus.DONE)
    cur_title = None
    if run.current_subtask_id:
        sub = next((s for s in subtasks if s.id == run.current_subtask_id), None)
        cur_title = sub.title if sub else None
    out = schemas.AutopilotRunOut.model_validate(run)
    out.current_subtask_title = cur_title
    out.done_slices = done
    out.total_slices = len(subtasks)
    return out


def get_state(db: Session, task: Task, default_cli: Optional[str] = None) -> schemas.AutopilotStateOut:
    run = latest_run(db, task.id)
    handoffs: List[schemas.AgentHandoffOut] = []
    if run:
        rows = list(db.scalars(
            select(AgentHandoff).where(AgentHandoff.run_id == run.id).order_by(AgentHandoff.id.asc())
        ))
        handoffs = [schemas.AgentHandoffOut.model_validate(h) for h in rows]
    return schemas.AutopilotStateOut(
        run=_serialize_run(db, task, run) if run else None,
        handoffs=handoffs,
        effective_profiles=resolve_effective_profiles(db, task, default_cli=default_cli),
    )


def _pick_next_slice(db: Session, task: Task) -> tuple[Optional[Subtask], str]:
    """Return (next_subtask, initial_phase). Prefers IN_REVIEW -> IN_PROGRESS -> first ready TODO."""
    board = kanban.build_board(db, task)
    in_rev = board.columns.get(SubtaskStatus.IN_REVIEW) or []
    if in_rev:
        return db.get(Subtask, in_rev[0].id), "reviewer"
    in_prog = board.columns.get(SubtaskStatus.IN_PROGRESS) or []
    if in_prog:
        return db.get(Subtask, in_prog[0].id), "executor"
    if board.ready_subtask_ids:
        return db.get(Subtask, board.ready_subtask_ids[0]), "executor"
    return None, "done"


def _all_done(db: Session, task: Task) -> bool:
    subtasks = list(db.scalars(select(Subtask).where(Subtask.task_id == task.id)))
    return bool(subtasks) and all(s.status == SubtaskStatus.DONE for s in subtasks)


def _add_handoff(
    db: Session,
    run: AutopilotRun,
    from_role: str,
    to_role: str,
    verdict: str,
    summary: str,
    subtask_id: Optional[int] = None,
    details: Optional[dict] = None,
    cli: Optional[str] = None,
    account: Optional[str] = None,
    model: Optional[str] = None,
    session_key: Optional[str] = None,
) -> AgentHandoff:
    h = AgentHandoff(
        run_id=run.id,
        task_id=run.task_id,
        subtask_id=subtask_id if subtask_id is not None else run.current_subtask_id,
        round=run.round,
        from_role=from_role,
        to_role=to_role,
        verdict=verdict,
        summary=summary.strip(),
        details=details,
        cli=cli,
        account=account,
        model=model,
        session_key=session_key,
    )
    db.add(h)
    return h


def _advance_or_complete(db: Session, task: Task, run: AutopilotRun) -> None:
    """Move run to the next ready subtask, complete if all done, or escalate if only blocked subtasks remain."""
    nxt, phase = _pick_next_slice(db, task)
    if nxt is not None:
        run.current_subtask_id = nxt.id
        run.current_phase = phase
        run.round = 1
        run.status = "running"
        run.active_session_key = None
        run.escalation_reason = None
        run.escalation_question = None
        run.escalation_context = None
        run.human_answer = None
        run.last_error = None
        return
    if _all_done(db, task):
        run.status = "completed"
        run.current_phase = "done"
        run.current_subtask_id = None
        run.active_session_key = None
        run.escalation_reason = None
        run.escalation_question = None
        run.escalation_context = None
        run.finished_at = _utcnow()
        _add_handoff(
            db, run, "system", "human", "completed",
            "All subtasks are DONE. Ready for final human review, learnings extraction, and merge/PR.",
            subtask_id=None,
        )
        return
    # Remaining subtasks exist but none are ready (blocked or cyclic dependencies)
    run.status = "waiting_human"
    run.current_phase = "human"
    run.active_session_key = None
    run.escalation_reason = "blocked"
    run.escalation_question = "Remaining subtasks are blocked or waiting on unmet dependencies. Unblock them to continue."
    run.escalation_context = None


def start_run(db: Session, task: Task, body: schemas.AutopilotStartIn) -> schemas.AutopilotStateOut:
    existing = active_run(db, task.id)
    if existing:
        raise Conflict(
            "An Autopilot run (#{}) is already {} for this task. Resume or stop it first.".format(
                existing.id, existing.status
            )
        )
    nxt, phase = _pick_next_slice(db, task)
    if nxt is None:
        if _all_done(db, task):
            raise Conflict("All subtasks are already DONE — nothing left for Autopilot to run.")
        raise Conflict("No ready subtasks to run (check blocked subtasks or dependencies).")

    # Ensure task branch exists (idempotent, including unborn repos)
    service.start_branches(db, task)

    run = AutopilotRun(
        task_id=task.id,
        status="running",
        auto_approve_slices=body.auto_approve_slices,
        max_rounds=body.max_rounds,
        current_subtask_id=nxt.id,
        current_phase=phase,
        round=1,
    )
    db.add(run)
    db.flush()
    _add_handoff(
        db, run, "human", phase, "started",
        "Started Autopilot on subtask #{}: {} (auto_approve_slices={}, max_rounds={})".format(
            nxt.id, nxt.title, body.auto_approve_slices, body.max_rounds
        ),
        subtask_id=nxt.id,
    )
    db.commit()
    return get_state(db, task)


def pause_run(db: Session, task: Task) -> schemas.AutopilotStateOut:
    run = active_run(db, task.id)
    if not run:
        raise NotFound("No active Autopilot run for this task.")
    run.status = "paused"
    run.active_session_key = None
    _add_handoff(db, run, "human", "human", "paused", "Autopilot paused by human.")
    db.commit()
    return get_state(db, task)


def resume_run(db: Session, task: Task) -> schemas.AutopilotStateOut:
    run = active_run(db, task.id)
    if not run:
        raise NotFound("No active Autopilot run for this task.")
    if run.status == "waiting_human":
        raise Conflict("Autopilot is waiting for a human decision. Use the Answer / Approve action instead.")
    run.status = "running"
    run.last_error = None
    _add_handoff(db, run, "human", run.current_phase, "resumed", "Autopilot resumed by human.")
    db.commit()
    return get_state(db, task)


def stop_run(db: Session, task: Task) -> schemas.AutopilotStateOut:
    run = active_run(db, task.id)
    if not run:
        raise NotFound("No active Autopilot run for this task.")
    run.status = "stopped"
    run.active_session_key = None
    run.finished_at = _utcnow()
    _add_handoff(db, run, "human", "human", "stopped", "Autopilot stopped by human.")
    db.commit()
    return get_state(db, task)


def _agent_label(cli: Optional[str], model: Optional[str]) -> str:
    parts = [p for p in (cli, model) if p]
    return "agent:" + "/".join(parts) if parts else "agent:reviewer"


def record_verdict(db: Session, task: Task, data: schemas.AutopilotVerdictIn) -> schemas.AutopilotStateOut:
    run = active_run(db, task.id)
    if not run:
        raise Conflict("No active Autopilot run for this task. Start Autopilot first, or use manual Review.")
    sub_id = data.subtask_id or run.current_subtask_id
    if not sub_id:
        raise Conflict("No subtask specified and Autopilot has no active subtask.")
    sub = db.get(Subtask, sub_id)
    if not sub or sub.task_id != task.id:
        raise NotFound("Subtask {} not found in task {}.".format(sub_id, task.id))

    if data.decision == "approve":
        to_role = "done" if run.auto_approve_slices else "human"
    elif data.decision == "request_changes":
        to_role = "executor" if run.round < run.max_rounds else "human"
    else:
        to_role = "human"

    _add_handoff(
        db, run, "reviewer", to_role, data.decision, data.summary,
        subtask_id=sub.id,
        details={"question": data.question} if data.question else None,
        cli=data.cli, account=data.account, model=data.model, session_key=data.session_key,
    )
    db.add(SubtaskNote(
        subtask_id=sub.id,
        author="reviewer",
        content="Reviewer verdict ({}): {}".format(data.decision, data.summary.strip()),
    ))

    if data.decision == "approve":
        if run.auto_approve_slices:
            sub.status = SubtaskStatus.DONE
            sub.blocked_reason = None
            sub.approved_by = _agent_label(data.cli, data.model)
            db.flush()
            _advance_or_complete(db, task, run)
        else:
            run.status = "waiting_human"
            run.current_phase = "human"
            run.active_session_key = None
            run.escalation_reason = "slice_approval"
            run.escalation_question = "Reviewer approved subtask #{} ({}). Approve slice to continue?".format(
                sub.id, sub.title
            )
            run.escalation_context = data.summary.strip()
    elif data.decision == "request_changes":
        if run.round < run.max_rounds:
            sub.status = SubtaskStatus.IN_PROGRESS
            sub.blocked_reason = None
            if task.status == TaskStatus.TODO:
                task.status = TaskStatus.IN_PROGRESS
            run.round += 1
            run.current_subtask_id = sub.id
            run.current_phase = "executor"
            run.status = "running"
            run.active_session_key = None
            run.escalation_reason = None
            run.escalation_question = None
            run.escalation_context = None
        else:
            run.status = "waiting_human"
            run.current_phase = "human"
            run.active_session_key = None
            run.escalation_reason = "max_rounds"
            run.escalation_question = (
                "Subtask #{} ({}) did not converge after {} round(s). Review findings and decide how to proceed."
            ).format(sub.id, sub.title, run.max_rounds)
            run.escalation_context = data.summary.strip()
    else:  # escalate_human
        run.status = "waiting_human"
        run.current_phase = "human"
        run.active_session_key = None
        run.escalation_reason = "reviewer_escalate"
        run.escalation_question = (data.question or data.summary).strip()
        run.escalation_context = data.summary.strip()

    db.commit()
    return get_state(db, task)


def answer_escalation(db: Session, task: Task, data: schemas.AutopilotAnswerIn) -> schemas.AutopilotStateOut:
    run = active_run(db, task.id)
    if not run:
        raise NotFound("No active Autopilot run for this task.")

    sub = db.get(Subtask, run.current_subtask_id) if run.current_subtask_id else None
    answer_text = data.answer.strip()

    if data.action == "stop":
        _add_handoff(db, run, "human", "human", "stopped", answer_text or "Stopped by human from escalation.")
        run.status = "stopped"
        run.active_session_key = None
        run.finished_at = _utcnow()
        db.commit()
        return get_state(db, task)

    if data.action == "approve_slice":
        if not sub:
            raise Conflict("No active subtask to approve.")
        sub.status = SubtaskStatus.DONE
        sub.blocked_reason = None
        sub.approved_by = "human"
        if answer_text:
            db.add(SubtaskNote(subtask_id=sub.id, author="human", content="Human approval note: " + answer_text))
        _add_handoff(
            db, run, "human", "done", "approve",
            answer_text or "Approved subtask #{} by human.".format(sub.id),
            subtask_id=sub.id,
        )
        db.flush()
        _advance_or_complete(db, task, run)
        db.commit()
        return get_state(db, task)

    if data.action == "retry_launch":
        if run.escalation_context in ("executor", "reviewer"):
            target_phase = run.escalation_context
        elif run.escalation_question and "reviewer" in run.escalation_question.lower():
            target_phase = "reviewer"
        else:
            target_phase = "executor"
        run.current_phase = target_phase
        run.status = "running"
        run.active_session_key = None
        run.escalation_reason = None
        run.escalation_question = None
        run.escalation_context = None
        run.last_error = None
        _add_handoff(
            db, run, "human", target_phase, "retried",
            answer_text or "Retried launching {} session.".format(target_phase),
            subtask_id=sub.id if sub else None,
        )
        db.commit()
        return get_state(db, task)

    # action == "resume_executor"
    if sub:
        if answer_text:
            db.add(SubtaskNote(subtask_id=sub.id, author="human", content="Human decision (Autopilot): " + answer_text))
        if sub.status in (SubtaskStatus.IN_REVIEW, SubtaskStatus.BLOCKED, SubtaskStatus.TODO):
            sub.status = SubtaskStatus.IN_PROGRESS
            sub.blocked_reason = None
        if task.status == TaskStatus.TODO:
            task.status = TaskStatus.IN_PROGRESS
    run.human_answer = answer_text or None
    if run.round >= run.max_rounds:
        run.max_rounds = run.round + 1
    run.round += 1
    run.current_phase = "executor"
    run.status = "running"
    run.active_session_key = None
    run.escalation_reason = None
    run.escalation_question = None
    run.escalation_context = None
    run.last_error = None
    _add_handoff(
        db, run, "human", "executor", "human_reply",
        answer_text or "Human resumed Executor for another round.",
        subtask_id=sub.id if sub else None,
    )
    db.commit()
    return get_state(db, task)


def update_step(db: Session, task: Task, data: schemas.AutopilotStepUpdateIn) -> schemas.AutopilotStateOut:
    """Internal coordination endpoint used by the host bridge orchestrator to report phase/session/verify transitions."""
    run = active_run(db, task.id)
    if not run:
        raise NotFound("No active Autopilot run for this task.")
    if data.phase is not None:
        run.current_phase = data.phase
    if data.status is not None:
        run.status = data.status
        if data.status in ("completed", "stopped", "failed"):
            run.finished_at = _utcnow()
    if data.active_session_key is not None:
        run.active_session_key = data.active_session_key or None
    if data.escalation_reason is not None:
        run.escalation_reason = data.escalation_reason or None
    if data.escalation_question is not None:
        run.escalation_question = data.escalation_question or None
    if data.escalation_context is not None:
        run.escalation_context = data.escalation_context or None
    if data.last_error is not None:
        run.last_error = data.last_error or None
    if data.handoff_from and data.handoff_to and data.handoff_verdict:
        _add_handoff(
            db, run, data.handoff_from, data.handoff_to, data.handoff_verdict,
            data.handoff_summary or "",
            details=data.handoff_details,
            cli=data.cli, account=data.account, model=data.model,
            session_key=data.active_session_key or run.active_session_key,
        )
    db.commit()
    return get_state(db, task)


def list_active_runs(db: Session) -> List[dict]:
    """Summary of all active/waiting Autopilot runs across projects (powers Inbox / Agent Center)."""
    runs = list(db.scalars(
        select(AutopilotRun)
        .where(AutopilotRun.status.in_(ACTIVE_STATUSES))
        .order_by(AutopilotRun.updated_at.desc())
    ))
    out = []
    for r in runs:
        task = db.get(Task, r.task_id)
        if not task:
            continue
        ser = _serialize_run(db, task, r)
        out.append({
            **ser.model_dump(mode="json"),
            "project_id": task.project_id,
            "task_title": task.title,
        })
    return out
