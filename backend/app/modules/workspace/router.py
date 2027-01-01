import re
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.events import bus
from app.modules.kanban import service as kanban
from app.modules.workspace import ai_review, autopilot, checkpoints, quality, schemas, service

router = APIRouter(prefix="/api")


def _call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except kanban.NotFound as e:
        raise HTTPException(404, str(e))
    except kanban.Conflict as e:
        raise HTTPException(409, str(e))


@router.get("/tasks/{task_id}/workspace", response_model=List[schemas.RepoWorkspace], tags=["git"],
            summary="Git state of every repo of the task")
def get_workspace(task_id: int, db: Session = Depends(get_db)):
    """For each repo of the task: path, verify command, current branch, clean/dirty and the task branch."""
    return service.status(db, _call(kanban.get_task, db, task_id))


@router.post("/tasks/{task_id}/branch", response_model=List[schemas.BranchOut], tags=["git"],
             summary="Create or check out the task branch in all its repos")
def task_branch(task_id: int, db: Session = Depends(get_db)):
    """Creates `task-<id>-<slug>` from each repo's current branch (or an isolated git worktree when enabled on the project); idempotent.
    Call this before editing files for a task."""
    task = _call(kanban.get_task, db, task_id)
    out = _call(service.start_branches, db, task)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return out


@router.get("/tasks/{task_id}/overlaps", response_model=List[schemas.TaskOverlap], tags=["git"],
            summary="Detect file overlaps with other active tasks in the same repositories")
def task_overlaps(task_id: int, db: Session = Depends(get_db)):
    return _call(service.overlaps, db, _call(kanban.get_task, db, task_id))


@router.delete("/tasks/{task_id}/worktrees", tags=["git"],
               summary="Safely remove isolated git worktrees for a task (branches and commits are kept)")
def cleanup_task_worktrees(task_id: int, force: bool = Query(False), db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    res = _call(service.cleanup_worktrees, db, task, force=force)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return res


@router.get("/projects/{project_id}/worktrees", response_model=schemas.ProjectWorktreesOut, tags=["git"],
            summary="List active isolated git worktrees of a project with disk usage")
def list_project_worktrees(project_id: int, db: Session = Depends(get_db)):
    _call(kanban.get_project, db, project_id)
    return service.list_project_worktrees(db, project_id)


@router.post("/projects/{project_id}/worktrees/prune", response_model=schemas.PruneWorktreesOut, tags=["git"],
             summary="Clean up clean worktrees across a project to reclaim disk space")
def prune_project_worktrees(project_id: int, all_clean: bool = Query(False), db: Session = Depends(get_db)):
    _call(kanban.get_project, db, project_id)
    res = service.prune_project_worktrees(db, project_id, all_clean=all_clean)
    bus.publish("workspace.updated", project_id, {})
    return res


@router.post("/tasks/{task_id}/repos/{repo_id}/commit", response_model=schemas.CommitOut, status_code=201,
             tags=["git"], summary="Commit all changes of a repo on the task branch")
def task_commit(task_id: int, repo_id: int, body: schemas.CommitIn, background: BackgroundTasks, db: Session = Depends(get_db)):
    """Stages everything in that repo and commits on the task branch with the prefix `[task #id]`
    (and `[subtask #id]` if `subtask_id` is given). Fails if there is nothing to commit or the repo is on another branch."""
    task = _call(kanban.get_task, db, task_id)
    out = _call(service.commit, db, task, repo_id, body)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    if body.subtask_id:
        bus.publish("subtask.note_added", task.project_id, {"id": body.subtask_id, "task_id": task.id})
    from app.core.database import SessionLocal
    from app.modules.knowledge import service as knowledge_service

    def _bg_index(pid: int, rid: int):
        with SessionLocal() as bg_db:
            knowledge_service.on_repo_committed(bg_db, pid, rid)

    background.add_task(_bg_index, task.project_id, repo_id)
    return out


@router.get("/tasks/{task_id}/diff", response_model=List[schemas.RepoDiff], tags=["git"],
            summary="Committed changes of the task branch in each repo")
def task_diff(task_id: int, db: Session = Depends(get_db)):
    """Commits and patch of the task branch relative to its base, per repo that has a task branch."""
    return _call(service.diff, db, _call(kanban.get_task, db, task_id))


@router.get("/tasks/{task_id}/checkpoints", tags=["git"])
def list_checkpoints(task_id: int, db: Session = Depends(get_db)):
    return checkpoints.history(db, _call(kanban.get_task, db, task_id))


@router.post("/tasks/{task_id}/checkpoints", tags=["git"], status_code=201)
def create_checkpoint(task_id: int, body: schemas.CheckpointIn, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    try:
        result = checkpoints.create(db, task, body)
    except checkpoints.CheckpointLimitExceeded as e:
        raise HTTPException(409, str(e), headers={"X-AW-Checkpoint-Limit": "1"})
    except kanban.Conflict as e:
        raise HTTPException(409, str(e))
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return result


@router.get("/tasks/{task_id}/checkpoints/{key}/compare", tags=["git"])
def compare_checkpoint(task_id: int, key: int, other: Optional[int] = None, db: Session = Depends(get_db)):
    return _call(checkpoints.compare, db, _call(kanban.get_task, db, task_id), key, other)


@router.post("/tasks/{task_id}/checkpoints/{key}/restore", tags=["git"])
def restore_checkpoint(task_id: int, key: int, body: schemas.RestoreIn, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    backup = _call(checkpoints.restore, db, task, key, body)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return backup


@router.get("/tasks/{task_id}/review", tags=["git"], summary="Task changes by file and last verification per repo")
def task_review(task_id: int, db: Session = Depends(get_db)):
    return _call(service.review, db, _call(kanban.get_task, db, task_id))


@router.get("/tasks/{task_id}/quality", tags=["verification"], summary="Current project approval checks for this task")
def task_quality(task_id: int, include_review: bool = False, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    repos = service.review(db, task) if include_review else None
    result = quality.evaluate(db, task, repos)
    if include_review:
        result["repos"] = repos
    return result


@router.get("/tasks/{task_id}/ai-review/input", tags=["git"], summary="Numbered files for the Reviewer")
def review_input(task_id: int, db: Session = Depends(get_db)):
    return _call(ai_review.review_input, db, _call(kanban.get_task, db, task_id))


@router.get("/tasks/{task_id}/ai-review", tags=["git"], summary="Latest AI review and human decisions")
def latest_review(task_id: int, db: Session = Depends(get_db)):
    return ai_review.latest(db, _call(kanban.get_task, db, task_id))


@router.post("/tasks/{task_id}/ai-review", tags=["git"], summary="Publish a complete Reviewer report")
def publish_review(task_id: int, body: schemas.ReviewReportIn, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    report = _call(ai_review.publish, db, task, body)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return report


@router.post("/tasks/{task_id}/ai-review/findings/{index}", tags=["git"], summary="Dismiss or convert a finding")
def decide_finding(task_id: int, index: int, body: schemas.FindingDecision, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    report = _call(ai_review.decide, db, task, index, body)
    if body.action == "create":
        bus.publish("subtask.created", task.project_id, {"task_id": task.id, "id": report["findings"][index]["subtask_id"]})
    else:
        bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return report


@router.post("/tasks/{task_id}/verify", response_model=List[schemas.CommandRunOut], tags=["verification"],
             summary="Run the verify commands of the task's repos")
def task_verify(task_id: int, db: Session = Depends(get_db)):
    """Runs each repo's verify_command in that repo and returns exit code and output (200 even if one fails:
    check `exit_code`). Moving a subtask to IN_REVIEW runs this automatically."""
    task = _call(kanban.get_task, db, task_id)
    rows = _call(service.verify, db, task)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return rows


@router.get("/projects/{project_id}/commands", response_model=List[schemas.CommandRunOut], tags=["verification"],
            summary="Command history")
def command_history(project_id: int, task_id: Optional[int] = None, subtask_id: Optional[int] = None,
                    limit: int = Query(50, le=200), db: Session = Depends(get_db)):
    """Audit log of git operations and verification runs, newest first."""
    _call(kanban.get_project, db, project_id)
    return service.history(db, project_id, task_id, subtask_id, limit)


@router.post("/tasks/{task_id}/terminal-sessions", response_model=schemas.TerminalSessionOut, tags=["terminals"],
             summary="Register (or touch) an agent terminal session of the task")
def register_terminal_session(task_id: int, body: schemas.TerminalSessionIn, db: Session = Depends(get_db)):
    """Called by the terminal bridge when a session starts or is reopened. Upserts by `cli_session`."""
    task = _call(kanban.get_task, db, task_id)
    rec = _call(service.register_terminal_session, db, task, body)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return rec


@router.get("/tasks/{task_id}/terminal-sessions", response_model=List[schemas.TerminalSessionOut], tags=["terminals"],
            summary="Terminal sessions opened for the task (newest first)")
def list_terminal_sessions(task_id: int, db: Session = Depends(get_db)):
    return service.list_terminal_sessions(db, _call(kanban.get_task, db, task_id))


@router.get("/terminal-sessions", response_model=List[schemas.TerminalSessionOut], tags=["terminals"],
            summary="Every registered terminal session (all tasks)")
def list_all_terminal_sessions(cli: Optional[str] = Query(None), db: Session = Depends(get_db)):
    return service.list_all_terminal_sessions(db, cli)


@router.get("/terminal-sessions/by-key/{key}", response_model=schemas.TerminalSessionOut, tags=["terminals"],
            summary="Latest terminal session registered under a tmux key")
def terminal_session_by_key(key: str, db: Session = Depends(get_db)):
    return _call(service.terminal_session_by_key, db, key)


@router.get("/terminal-sessions/{session_id}", response_model=schemas.TerminalSessionOut, tags=["terminals"],
            summary="One registered terminal session")
def get_terminal_session(session_id: int, db: Session = Depends(get_db)):
    return _call(service.get_terminal_session, db, session_id)


@router.put("/terminal-usage", tags=["terminals"], response_model=dict,
            summary="Store the AI-credit usage of terminal sessions (called by the bridge after reading the CLI's logs)")
def put_terminal_usage(body: schemas.TerminalUsageBatch, db: Session = Depends(get_db)):
    return {"updated": service.put_terminal_usage(db, body)}


@router.put("/account-quota/{account}", status_code=204, tags=["terminals"],
            summary="Store the plan credits of a GitHub account (called by the bridge after reading /usage)")
def put_account_quota(account: str, body: schemas.AccountQuotaIn, db: Session = Depends(get_db)):
    if not re.match(r"^[A-Za-z0-9_.@-]{1,100}$", account):
        raise HTTPException(422, "Invalid account")
    service.put_account_quota(db, account, body)


@router.put("/cli-quota/{cli}", status_code=204, tags=["terminals"],
            summary="Store a structured quota snapshot of a CLI provider (e.g. agy)")
def put_cli_quota(cli: str, body: schemas.CliQuotaIn, db: Session = Depends(get_db)):
    _call(service.put_cli_quota, db, cli, body)


@router.get("/search", tags=["workspace"], summary="Find workspace items for the command palette")
def search_workspace(q: str = Query(..., min_length=1, max_length=120, pattern=r"\S"), db: Session = Depends(get_db)):
    return service.search_workspace(db, q.strip())


@router.get("/overview", tags=["terminals"], response_model=dict,
            summary="Home page data: subtask progress per project and the most recent agent sessions")
def get_overview(live: Optional[List[str]] = Query(None), db: Session = Depends(get_db)):
    return service.overview(db, live=live)


@router.get("/usage", tags=["terminals"], response_model=dict,
            summary="Agent usage (AI credits, requests, tokens) per GitHub account")
def get_usage(db: Session = Depends(get_db)):
    return service.usage_summary(db)


@router.delete("/terminal-sessions/{session_id}", status_code=204, tags=["terminals"],
               summary="Forget a terminal session (does not touch the CLI's own history)")
def delete_terminal_session(session_id: int, db: Session = Depends(get_db)):
    _call(service.delete_terminal_session, db, session_id)


@router.get("/mode-settings", response_model=List[schemas.ModeSettingOut], tags=["terminals"],
            summary="Default model options of every agent mode for a CLI")
def list_mode_settings(cli: str = Query("copilot"), db: Session = Depends(get_db)):
    return _call(service.list_mode_settings, db, cli)


@router.put("/mode-settings/{mode}", response_model=schemas.ModeSettingOut, tags=["terminals"],
            summary="Set the default model, reasoning effort and credit limit of an agent mode for a CLI")
def put_mode_setting(mode: str, body: schemas.ModeSettingIn, cli: str = Query("copilot"), db: Session = Depends(get_db)):
    """Empty values mean 'the CLI's own default'. Terminals of that mode start with these (editable per session)."""
    return _call(service.put_mode_setting, db, mode, body, cli)


@router.get("/model-catalog", response_model=dict, tags=["terminals"],
            summary="Models available per CLI (last sync, or built-in suggestions)")
def get_model_catalog(db: Session = Depends(get_db)):
    return {cli: [m.model_dump(mode="json") for m in items] for cli, items in service.model_catalog(db).items()}


@router.put("/model-catalog/{cli}", response_model=List[schemas.ModelOptionOut], tags=["terminals"],
            summary="Replace the model list of a CLI (called by the bridge after reading it from the CLI)")
def put_model_catalog(cli: str, body: schemas.ModelCatalogIn, db: Session = Depends(get_db)):
    return _call(service.replace_model_catalog, db, cli, body.models)


@router.get("/routing", response_model=schemas.RoutingConfig, tags=["terminals"],
            summary="Per-role CLI routing and soft budget warning threshold")
def get_routing(db: Session = Depends(get_db)):
    return service.get_routing(db)


@router.put("/routing", response_model=schemas.RoutingConfig, tags=["terminals"],
            summary="Update per-role CLI routing and soft budget warning threshold")
def put_routing(body: schemas.RoutingConfig, db: Session = Depends(get_db)):
    cfg = _call(service.put_routing, db, body)
    bus.publish("workspace.updated", None, {})
    return cfg


@router.post("/tasks/{task_id}/pipeline/prepare", response_model=schemas.PipelinePrepareOut, tags=["workspace"],
             summary="Prepare the next ready subtask for semi-automated execution (branch/worktree + checkpoint)")
def prepare_pipeline(task_id: int, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    board = kanban.build_board(db, task)
    if not board.ready_subtask_ids:
        raise HTTPException(409, "No ready subtasks to run (all TODO subtasks are blocked or done).")
    subtask = _call(kanban.get_subtask, db, board.ready_subtask_ids[0])
    branches = _call(service.start_branches, db, task)
    cp_id = None
    try:
        cp = checkpoints.create(
            db,
            task,
            schemas.CheckpointIn(
                name="Pipeline · before #{}".format(subtask.id),
                description="Auto checkpoint before running subtask #{}: {}".format(subtask.id, subtask.title),
                source="executor",
                agent="pipeline",
            ),
        )
        cp_id = cp["id"]
    except checkpoints.CheckpointLimitExceeded:
        cp_id = None
    except kanban.Conflict as e:
        raise HTTPException(409, str(e))
    profiles = autopilot.resolve_effective_profiles(db, task)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return schemas.PipelinePrepareOut(
        subtask_id=subtask.id,
        subtask_title=subtask.title,
        checkpoint_id=cp_id,
        branches=branches,
        executor_cli=profiles["executor"].cli,
        reviewer_cli=profiles["reviewer"].cli,
    )


# ---------- Per-Task Agent Config Overrides ----------

@router.get("/task-agent-configs", tags=["workspace"],
            summary="List all active tasks and their per-task agent profile overrides")
def list_task_agent_configs(cli: Optional[str] = Query(None), db: Session = Depends(get_db)):
    return {"tasks": autopilot.list_task_agent_configs(db, default_cli=cli)}


@router.get("/tasks/{task_id}/agent-config", response_model=schemas.TaskAgentConfigOut, tags=["workspace"],
            summary="Get per-task agent role overrides and resolved effective profiles")
def get_task_agent_config(task_id: int, cli: Optional[str] = Query(None), db: Session = Depends(get_db)):
    return autopilot.get_task_agent_config(db, _call(kanban.get_task, db, task_id), default_cli=cli)


@router.put("/tasks/{task_id}/agent-config", response_model=schemas.TaskAgentConfigOut, tags=["workspace"],
            summary="Set per-task agent role overrides (CLI, account, model, effort, max_credits)")
def put_task_agent_config(task_id: int, body: schemas.TaskAgentConfig, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    out = _call(autopilot.put_task_agent_config, db, task, body)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return out


# ---------- Autonomous Multi-Agent Autopilot ----------

@router.get("/autopilot/active", tags=["workspace"],
            summary="List all active or waiting-for-human Autopilot runs across projects")
def list_active_autopilots(db: Session = Depends(get_db)):
    return {"runs": autopilot.list_active_runs(db)}


@router.get("/tasks/{task_id}/autopilot", response_model=schemas.AutopilotStateOut, tags=["workspace"],
            summary="Get current/latest Autopilot run state, handoffs, and effective role profiles for a task")
def get_autopilot(task_id: int, cli: Optional[str] = Query(None), db: Session = Depends(get_db)):
    return autopilot.get_state(db, _call(kanban.get_task, db, task_id), default_cli=cli)


@router.post("/tasks/{task_id}/autopilot/start", response_model=schemas.AutopilotStateOut, tags=["workspace"],
             summary="Start an opt-in multi-agent Autopilot loop for this task")
def start_autopilot(task_id: int, body: schemas.AutopilotStartIn, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    out = _call(autopilot.start_run, db, task, body)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return out


@router.post("/tasks/{task_id}/autopilot/pause", response_model=schemas.AutopilotStateOut, tags=["workspace"])
def pause_autopilot(task_id: int, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    out = _call(autopilot.pause_run, db, task)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return out


@router.post("/tasks/{task_id}/autopilot/resume", response_model=schemas.AutopilotStateOut, tags=["workspace"])
def resume_autopilot(task_id: int, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    out = _call(autopilot.resume_run, db, task)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return out


@router.post("/tasks/{task_id}/autopilot/stop", response_model=schemas.AutopilotStateOut, tags=["workspace"])
def stop_autopilot(task_id: int, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    out = _call(autopilot.stop_run, db, task)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return out


@router.post("/tasks/{task_id}/autopilot/verdict", response_model=schemas.AutopilotStateOut, tags=["workspace"],
             summary="Submit Reviewer agent verdict (approve | request_changes | escalate_human)")
def autopilot_verdict(task_id: int, body: schemas.AutopilotVerdictIn, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    out = _call(autopilot.record_verdict, db, task, body)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    bus.publish("board.updated", task.project_id, {"task_id": task.id})
    return out


@router.post("/tasks/{task_id}/autopilot/answer", response_model=schemas.AutopilotStateOut, tags=["workspace"],
             summary="Human answers an Autopilot escalation or approves a paused slice")
def autopilot_answer(task_id: int, body: schemas.AutopilotAnswerIn, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    out = _call(autopilot.answer_escalation, db, task, body)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    bus.publish("board.updated", task.project_id, {"task_id": task.id})
    return out


@router.post("/tasks/{task_id}/autopilot/step", response_model=schemas.AutopilotStateOut, tags=["workspace"],
             summary="Bridge orchestrator hook to update active phase, session key, or verify/error handoffs")
def autopilot_step(task_id: int, body: schemas.AutopilotStepUpdateIn, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    out = _call(autopilot.update_step, db, task, body)
    bus.publish("workspace.updated", task.project_id, {"task_id": task.id})
    return out
