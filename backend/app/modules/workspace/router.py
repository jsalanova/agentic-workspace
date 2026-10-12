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


@router.get("/projects/{project_id}/workspace", response_model=schemas.WorkspaceStatus, tags=["workspace"],
            summary="Workspace status")
def get_workspace(project_id: int, db: Session = Depends(get_db)):
    """Repo folder, verify command, current git branch and whether the working tree is clean."""
    return _call(service.status, _call(kanban.get_project, db, project_id))


@router.put("/projects/{project_id}/workspace", response_model=schemas.WorkspaceStatus, tags=["workspace"],
            summary="Configure project workspace")
def put_workspace(project_id: int, body: schemas.WorkspaceConfig, db: Session = Depends(get_db)):
    """Link the project to a git repo folder (created with `git init` or cloned) and set the verify command."""
    project = _call(kanban.get_project, db, project_id)
    _call(service.configure, db, project, body)
    bus.publish("workspace.updated", project_id, {})
    return _call(service.status, project)


@router.post("/tasks/{task_id}/branch", response_model=schemas.BranchOut, tags=["git"],
             summary="Create or check out the task branch")
def task_branch(task_id: int, db: Session = Depends(get_db)):
    """Creates `task-<id>-<slug>` from the current branch and checks it out; idempotent.
    Call this before editing files for a task."""
    task = _call(kanban.get_task, db, task_id)
    project = kanban.get_project(db, task.project_id)
    out = _call(service.start_branch, db, project, task)
    bus.publish("task.updated", project.id, {"id": task.id})
    return out


@router.post("/tasks/{task_id}/commit", response_model=schemas.CommitOut, status_code=201, tags=["git"],
             summary="Commit all changes on the task branch")
def task_commit(task_id: int, body: schemas.CommitIn, db: Session = Depends(get_db)):
    """Stages everything and commits on the task branch with the prefix `[task #id]`.
    Fails if there is nothing to commit or the repo is on another branch."""
    task = _call(kanban.get_task, db, task_id)
    project = kanban.get_project(db, task.project_id)
    out = _call(service.commit, db, project, task, body.message)
    bus.publish("task.note_added", project.id, {"id": task.id})
    return out


@router.get("/tasks/{task_id}/diff", response_model=schemas.DiffOut, tags=["git"],
            summary="Committed changes of the task branch vs its base")
def task_diff(task_id: int, db: Session = Depends(get_db)):
    """Commits and patch of the task branch relative to the branch it was created from."""
    task = _call(kanban.get_task, db, task_id)
    return _call(service.diff, kanban.get_project(db, task.project_id), task)


@router.post("/tasks/{task_id}/verify", response_model=schemas.CommandRunOut, tags=["verification"],
             summary="Run the project's verify command")
def task_verify(task_id: int, db: Session = Depends(get_db)):
    """Runs the project's verify_command in the repo and returns exit code and output (200 even if it fails:
    check `exit_code`). Moving the task to IN_REVIEW runs this automatically."""
    task = _call(kanban.get_task, db, task_id)
    project = kanban.get_project(db, task.project_id)
    row = _call(service.verify, db, project, task)
    bus.publish("task.updated", project.id, {"id": task.id})
    return row


@router.get("/projects/{project_id}/commands", response_model=List[schemas.CommandRunOut], tags=["verification"],
            summary="Command history")
def command_history(project_id: int, task_id: Optional[int] = None, limit: int = Query(50, le=200),
                    db: Session = Depends(get_db)):
    """Audit log of git operations and verification runs, newest first."""
    return service.history(db, _call(kanban.get_project, db, project_id), task_id, limit)
