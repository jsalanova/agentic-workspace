import re
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.events import bus
from app.modules.kanban import service as kanban
from app.modules.workspace import schemas, service

router = APIRouter(prefix="/api")


def _call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except kanban.NotFound as e:
        raise HTTPException(404, str(e))
    except kanban.Conflict as e:
        raise HTTPException(409, str(e))


@router.get("/epics/{epic_id}/workspace", response_model=List[schemas.RepoWorkspace], tags=["git"],
            summary="Git state of every repo of the epic")
def get_workspace(epic_id: int, db: Session = Depends(get_db)):
    """For each repo of the epic: path, verify command, current branch, clean/dirty and the epic branch."""
    return service.status(db, _call(kanban.get_epic, db, epic_id))


@router.post("/epics/{epic_id}/branch", response_model=List[schemas.BranchOut], tags=["git"],
             summary="Create or check out the epic branch in all its repos")
def epic_branch(epic_id: int, db: Session = Depends(get_db)):
    """Creates `epic-<id>-<slug>` from each repo's current branch and checks it out; idempotent.
    Call this before editing files for an epic."""
    epic = _call(kanban.get_epic, db, epic_id)
    out = _call(service.start_branches, db, epic)
    bus.publish("workspace.updated", epic.project_id, {"epic_id": epic.id})
    return out


@router.post("/epics/{epic_id}/repos/{repo_id}/commit", response_model=schemas.CommitOut, status_code=201,
             tags=["git"], summary="Commit all changes of a repo on the epic branch")
def epic_commit(epic_id: int, repo_id: int, body: schemas.CommitIn, db: Session = Depends(get_db)):
    """Stages everything in that repo and commits on the epic branch with the prefix `[epic #id]`
    (and `[task #id]` if `task_id` is given). Fails if there is nothing to commit or the repo is on another branch."""
    epic = _call(kanban.get_epic, db, epic_id)
    out = _call(service.commit, db, epic, repo_id, body)
    bus.publish("workspace.updated", epic.project_id, {"epic_id": epic.id})
    if body.task_id:
        bus.publish("task.note_added", epic.project_id, {"id": body.task_id, "epic_id": epic.id})
    return out


@router.get("/epics/{epic_id}/diff", response_model=List[schemas.RepoDiff], tags=["git"],
            summary="Committed changes of the epic branch in each repo")
def epic_diff(epic_id: int, db: Session = Depends(get_db)):
    """Commits and patch of the epic branch relative to its base, per repo that has an epic branch."""
    return _call(service.diff, db, _call(kanban.get_epic, db, epic_id))


@router.post("/epics/{epic_id}/verify", response_model=List[schemas.CommandRunOut], tags=["verification"],
             summary="Run the verify commands of the epic's repos")
def epic_verify(epic_id: int, db: Session = Depends(get_db)):
    """Runs each repo's verify_command in that repo and returns exit code and output (200 even if one fails:
    check `exit_code`). Moving a task to IN_REVIEW runs this automatically."""
    epic = _call(kanban.get_epic, db, epic_id)
    rows = _call(service.verify, db, epic)
    bus.publish("workspace.updated", epic.project_id, {"epic_id": epic.id})
    return rows


@router.get("/projects/{project_id}/commands", response_model=List[schemas.CommandRunOut], tags=["verification"],
            summary="Command history")
def command_history(project_id: int, epic_id: Optional[int] = None, task_id: Optional[int] = None,
                    limit: int = Query(50, le=200), db: Session = Depends(get_db)):
    """Audit log of git operations and verification runs, newest first."""
    _call(kanban.get_project, db, project_id)
    return service.history(db, project_id, epic_id, task_id, limit)


@router.post("/epics/{epic_id}/terminal-sessions", response_model=schemas.TerminalSessionOut, tags=["terminals"],
             summary="Register (or touch) an agent terminal session of the epic")
def register_terminal_session(epic_id: int, body: schemas.TerminalSessionIn, db: Session = Depends(get_db)):
    """Called by the terminal bridge when a session starts or is reopened. Upserts by `cli_session`."""
    epic = _call(kanban.get_epic, db, epic_id)
    rec = _call(service.register_terminal_session, db, epic, body)
    bus.publish("workspace.updated", epic.project_id, {"epic_id": epic.id})
    return rec


@router.get("/epics/{epic_id}/terminal-sessions", response_model=List[schemas.TerminalSessionOut], tags=["terminals"],
            summary="Terminal sessions opened for the epic (newest first)")
def list_terminal_sessions(epic_id: int, db: Session = Depends(get_db)):
    return service.list_terminal_sessions(db, _call(kanban.get_epic, db, epic_id))


@router.get("/terminal-sessions", response_model=List[schemas.TerminalSessionOut], tags=["terminals"],
            summary="Every registered terminal session (all epics)")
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


@router.get("/overview", tags=["terminals"], response_model=dict,
            summary="Home page data: task progress per project and the most recent agent sessions")
def get_overview(db: Session = Depends(get_db)):
    return service.overview(db)


@router.get("/usage", tags=["terminals"], response_model=dict,
            summary="Agent usage (AI credits, requests, tokens) per GitHub account")
def get_usage(db: Session = Depends(get_db)):
    return service.usage_summary(db)


@router.delete("/terminal-sessions/{session_id}", status_code=204, tags=["terminals"],
               summary="Forget a terminal session (does not touch the CLI's own history)")
def delete_terminal_session(session_id: int, db: Session = Depends(get_db)):
    _call(service.delete_terminal_session, db, session_id)


@router.get("/mode-settings", response_model=List[schemas.ModeSettingOut], tags=["terminals"],
            summary="Default model options of every agent mode")
def list_mode_settings(db: Session = Depends(get_db)):
    return service.list_mode_settings(db)


@router.put("/mode-settings/{mode}", response_model=schemas.ModeSettingOut, tags=["terminals"],
            summary="Set the default model, reasoning effort and credit limit of an agent mode")
def put_mode_setting(mode: str, body: schemas.ModeSettingIn, db: Session = Depends(get_db)):
    """Empty values mean 'the CLI's own default'. Terminals of that mode start with these (editable per session)."""
    return _call(service.put_mode_setting, db, mode, body)


@router.get("/model-catalog", response_model=dict, tags=["terminals"],
            summary="Models available per CLI (last sync, or built-in suggestions)")
def get_model_catalog(db: Session = Depends(get_db)):
    return {cli: [m.model_dump(mode="json") for m in items] for cli, items in service.model_catalog(db).items()}


@router.put("/model-catalog/{cli}", response_model=List[schemas.ModelOptionOut], tags=["terminals"],
            summary="Replace the model list of a CLI (called by the bridge after reading it from the CLI)")
def put_model_catalog(cli: str, body: schemas.ModelCatalogIn, db: Session = Depends(get_db)):
    return _call(service.replace_model_catalog, db, cli, body.models)
