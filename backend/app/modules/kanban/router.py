from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.events import bus
from app.modules.kanban import schemas, service
from app.modules.kanban.models import Project, ProjectStatus, Task, TaskStatus
from app.modules.workspace import service as workspace_service

router = APIRouter(prefix="/api")


def _call(fn, *args):
    try:
        return fn(*args)
    except service.NotFound as e:
        raise HTTPException(404, str(e))
    except service.Conflict as e:
        raise HTTPException(409, str(e))


def _emit(type_: str, project_id: int, **data) -> None:
    bus.publish(type_, project_id, data)


# ---------- Global context ----------
@router.get("/context", response_model=schemas.ContextOut, tags=["context"], summary="Read global workspace context")
def read_global_context(db: Session = Depends(get_db)):
    """Markdown context shared by ALL projects. Read it before starting any work."""
    return {"content": service.get_global_context(db)}


@router.put("/context", response_model=schemas.ContextOut, tags=["context"], summary="Replace global workspace context")
def write_global_context(body: schemas.ContextBody, db: Session = Depends(get_db)):
    """Replace the global Markdown context (conventions, stack, rules for every project)."""
    content = service.set_global_context(db, body.content)
    bus.publish("context.updated", None, {})
    return {"content": content}


# ---------- Projects ----------
@router.get("/projects", response_model=List[schemas.ProjectOut], tags=["projects"], summary="List projects")
def list_projects(
    status: Optional[ProjectStatus] = Query(None, description="Filter by status. Omit for all."),
    db: Session = Depends(get_db),
):
    """List projects (epics). Each one has its own board and context."""
    q = select(Project).order_by(Project.id)
    if status:
        q = q.where(Project.status == status)
    return db.scalars(q).all()


@router.post("/projects", response_model=schemas.ProjectOut, status_code=201, tags=["projects"], summary="Create project")
def create_project(body: schemas.ProjectCreate, db: Session = Depends(get_db)):
    """Create a project (epic). Names are unique."""
    project = _call(service.create_project, db, body)
    _emit("project.created", project.id, id=project.id)
    return project


@router.get("/projects/{project_id}", response_model=schemas.ProjectDetail, tags=["projects"], summary="Get project")
def get_project(project_id: int, db: Session = Depends(get_db)):
    """Project details including its context and task counts per status."""
    p = _call(service.get_project, db, project_id)
    return schemas.ProjectDetail(**schemas.ProjectOut.model_validate(p).model_dump(),
                                 context_md=p.context_md, task_counts=service.task_counts(p))


@router.patch("/projects/{project_id}", response_model=schemas.ProjectOut, tags=["projects"], summary="Update project")
def update_project(project_id: int, body: schemas.ProjectUpdate, db: Session = Depends(get_db)):
    """Rename, change description or archive a project."""
    p = _call(service.get_project, db, project_id)
    p = _call(service.update_project, db, p, body)
    _emit("project.updated", p.id, id=p.id)
    return p


@router.delete("/projects/{project_id}", status_code=204, tags=["projects"], summary="Delete project")
def delete_project(project_id: int, db: Session = Depends(get_db)):
    """Permanently delete a project and all its tasks. Prefer archiving."""
    p = _call(service.get_project, db, project_id)
    db.delete(p)
    db.commit()
    _emit("project.deleted", project_id, id=project_id)


@router.get("/projects/{project_id}/context", response_model=schemas.AgentContext, tags=["context"],
            summary="Read combined context for a project")
def read_project_context(project_id: int, db: Session = Depends(get_db)):
    """Global + project context. Call this first when you start working on a project."""
    return service.agent_context(db, _call(service.get_project, db, project_id))


@router.put("/projects/{project_id}/context", response_model=schemas.ContextOut, tags=["context"],
            summary="Replace project context")
def write_project_context(project_id: int, body: schemas.ContextBody, db: Session = Depends(get_db)):
    """Replace the project's own Markdown context."""
    p = _call(service.get_project, db, project_id)
    p.context_md = body.content
    db.commit()
    _emit("context.updated", p.id)
    return {"content": p.context_md}


# ---------- Board & tasks ----------
@router.get("/projects/{project_id}/board", response_model=schemas.Board, tags=["tasks"], summary="Kanban board")
def get_board(project_id: int, db: Session = Depends(get_db)):
    """Tasks grouped by status column. `ready_task_ids` lists TODO tasks you can start now, best first."""
    return service.build_board(db, _call(service.get_project, db, project_id))


@router.get("/projects/{project_id}/tasks", response_model=List[schemas.TaskOut], tags=["tasks"], summary="List tasks")
def list_tasks(project_id: int, status: Optional[TaskStatus] = None, db: Session = Depends(get_db)):
    """Flat list of the project's tasks, optionally filtered by status."""
    _call(service.get_project, db, project_id)
    q = select(Task).where(Task.project_id == project_id).order_by(Task.id)
    if status:
        q = q.where(Task.status == status)
    return db.scalars(q).all()


@router.post("/projects/{project_id}/tasks", response_model=schemas.TaskOut, status_code=201, tags=["tasks"],
             summary="Create task")
def create_task(project_id: int, body: schemas.TaskCreate, db: Session = Depends(get_db)):
    """Create a task in a project. Provide clear acceptance_criteria and depends_on (task IDs in this project)."""
    task = _call(service.create_task, db, _call(service.get_project, db, project_id), body)
    _emit("task.created", project_id, id=task.id)
    return task


@router.get("/tasks/{task_id}", response_model=schemas.TaskDetail, tags=["tasks"], summary="Get task with notes")
def get_task(task_id: int, db: Session = Depends(get_db)):
    """Full task including its execution notes."""
    return _call(service.get_task, db, task_id)


@router.patch("/tasks/{task_id}", response_model=schemas.TaskOut, tags=["tasks"], summary="Edit task")
def update_task(task_id: int, body: schemas.TaskUpdate, db: Session = Depends(get_db)):
    """Edit title, description, priority, acceptance criteria, dependencies or branch. Does not change status."""
    task = _call(service.update_task, db, _call(service.get_task, db, task_id), body)
    _emit("task.updated", task.project_id, id=task.id)
    return task


@router.delete("/tasks/{task_id}", status_code=204, tags=["tasks"], summary="Delete task")
def delete_task(task_id: int, db: Session = Depends(get_db)):
    """Delete a task and its notes."""
    task = _call(service.get_task, db, task_id)
    pid = task.project_id
    db.delete(task)
    db.commit()
    _emit("task.deleted", pid, id=task_id)


@router.patch("/tasks/{task_id}/status", response_model=schemas.TaskOut, tags=["tasks"], summary="Change task status")
def change_status(task_id: int, body: schemas.StatusChange, db: Session = Depends(get_db)):
    """Move a task between columns. Cannot set DONE (use approve). IN_PROGRESS needs all dependencies DONE.
    BLOCKED needs a reason. When finished, move to IN_REVIEW and wait for human approval."""
    task = _call(service.get_task, db, task_id)
    if body.status == TaskStatus.IN_REVIEW and task.status != TaskStatus.IN_REVIEW:
        _call(workspace_service.verify_for_review, db, task)
    task = _call(service.change_status, db, task, body)
    _emit("task.status_changed", task.project_id, id=task.id, status=task.status.value)
    return task


@router.post("/tasks/{task_id}/approve", response_model=schemas.TaskOut, tags=["tasks"],
             summary="Approve task (human only)")
def approve_task(task_id: int, db: Session = Depends(get_db)):
    """HUMAN ACTION from the UI: moves an IN_REVIEW task to DONE. Agents must not call this endpoint."""
    task = _call(service.approve_task, db, _call(service.get_task, db, task_id))
    _emit("task.status_changed", task.project_id, id=task.id, status=task.status.value)
    return task


@router.get("/tasks/{task_id}/notes", response_model=List[schemas.NoteOut], tags=["notes"], summary="List notes")
def list_notes(task_id: int, db: Session = Depends(get_db)):
    """Execution log of a task, oldest first."""
    return _call(service.get_task, db, task_id).notes


@router.post("/tasks/{task_id}/notes", response_model=schemas.NoteOut, status_code=201, tags=["notes"],
             summary="Add note")
def add_note(task_id: int, body: schemas.NoteCreate, db: Session = Depends(get_db)):
    """Log a step, finding or decision on the task. Do this after each meaningful action."""
    task = _call(service.get_task, db, task_id)
    note = service.add_note(db, task, body)
    _emit("task.note_added", task.project_id, id=task.id, note_id=note.id)
    return note


# ---------- Real-time ----------
@router.get("/events", tags=["events"], summary="Server-Sent Events stream",
            response_class=StreamingResponse)
async def events(project_id: Optional[int] = Query(None, description="Only events for this project.")):
    """SSE stream of changes (project.*, task.*, context.updated). Used by the UI for live updates."""
    return StreamingResponse(bus.subscribe(project_id), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
