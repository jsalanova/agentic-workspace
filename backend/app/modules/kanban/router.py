from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.events import bus
from app.modules.kanban import schemas, service
from app.modules.knowledge import service as knowledge
from app.modules.skills import service as skills
from app.modules.kanban.models import Project, ProjectStatus, Task, TaskStatus
from app.modules.repos.schemas import RepoOut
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
    """List projects. A project is backed by one primary repo and holds a board of epics."""
    q = select(Project).order_by(Project.id)
    if status:
        q = q.where(Project.status == status)
    return db.scalars(q).unique().all()


@router.post("/projects", response_model=schemas.ProjectOut, status_code=201, tags=["projects"], summary="Create project")
def create_project(body: schemas.ProjectCreate, db: Session = Depends(get_db)):
    """Create a project on top of a registered repo (`repo_id` from GET /api/repos). Names are unique."""
    project = _call(service.create_project, db, body)
    _emit("project.created", project.id, id=project.id)
    return project


@router.get("/projects/{project_id}", response_model=schemas.ProjectDetail, tags=["projects"], summary="Get project")
def get_project(project_id: int, db: Session = Depends(get_db)):
    """Project details including its context and epic counts per status."""
    p = _call(service.get_project, db, project_id)
    return schemas.ProjectDetail(**schemas.ProjectOut.model_validate(p).model_dump(),
                                 context_md=p.context_md, epic_counts=service.epic_counts(p))


@router.patch("/projects/{project_id}", response_model=schemas.ProjectOut, tags=["projects"], summary="Update project")
def update_project(project_id: int, body: schemas.ProjectUpdate, db: Session = Depends(get_db)):
    """Rename, change description, primary repo, or archive a project."""
    p = _call(service.update_project, db, _call(service.get_project, db, project_id), body)
    _emit("project.updated", p.id, id=p.id)
    return p


@router.delete("/projects/{project_id}", status_code=204, tags=["projects"], summary="Delete project")
def delete_project(project_id: int, db: Session = Depends(get_db)):
    """Permanently delete a project with all its epics and tasks (repo files are untouched). Prefer archiving."""
    db.delete(_call(service.get_project, db, project_id))
    db.commit()
    knowledge.on_project_deleted(project_id)
    _emit("project.deleted", project_id, id=project_id)


@router.get("/projects/{project_id}/context", response_model=schemas.ContextOut, tags=["context"],
            summary="Read project context")
def read_project_context(project_id: int, db: Session = Depends(get_db)):
    """The project's own Markdown context."""
    return {"content": _call(service.get_project, db, project_id).context_md}


@router.put("/projects/{project_id}/context", response_model=schemas.ContextOut, tags=["context"],
            summary="Replace project context")
def write_project_context(project_id: int, body: schemas.ContextBody, db: Session = Depends(get_db)):
    """Replace the project's own Markdown context."""
    p = _call(service.get_project, db, project_id)
    p.context_md = body.content
    db.commit()
    _emit("context.updated", p.id)
    return {"content": p.context_md}


# ---------- Epics ----------
@router.get("/projects/{project_id}/board", response_model=schemas.EpicBoard, tags=["epics"],
            summary="Epic board of a project")
def get_epic_board(project_id: int, archived: bool = Query(False, description="Show archived epics instead."),
                   db: Session = Depends(get_db)):
    """Epics of the project grouped by status (TODO, IN_PROGRESS, DONE), highest priority first.
    Archived epics are hidden unless `archived=true`."""
    return service.build_epic_board(_call(service.get_project, db, project_id), archived)


@router.get("/projects/{project_id}/epics", response_model=List[schemas.EpicOut], tags=["epics"], summary="List epics")
def list_epics(project_id: int, db: Session = Depends(get_db)):
    """Flat list of the project's epics."""
    return _call(service.get_project, db, project_id).epics


@router.post("/projects/{project_id}/epics", response_model=schemas.EpicOut, status_code=201, tags=["epics"],
             summary="Create epic")
def create_epic(project_id: int, body: schemas.EpicCreate, db: Session = Depends(get_db)):
    """Create an epic (a feature) in a project. `repo_ids` are EXTRA repos besides the project's primary one.
    The epic starts with every skill enabled in the project; change them with PUT /api/epics/{id}/skills."""
    epic = _call(service.create_epic, db, _call(service.get_project, db, project_id), body)
    skills.assign_defaults(db, epic)
    _emit("epic.created", project_id, id=epic.id)
    return epic


def _detail(db: Session, epic) -> schemas.EpicDetail:
    return schemas.EpicDetail(**schemas.EpicOut.model_validate(epic).model_dump(),
                              repos=[RepoOut.model_validate(r) for r in service.epic_repos(db, epic)])


@router.get("/epics/{epic_id}", response_model=schemas.EpicDetail, tags=["epics"], summary="Get epic")
def get_epic(epic_id: int, db: Session = Depends(get_db)):
    """Epic with its task counts and all its repos."""
    return _detail(db, _call(service.get_epic, db, epic_id))


@router.patch("/epics/{epic_id}", response_model=schemas.EpicDetail, tags=["epics"], summary="Edit epic")
def update_epic(epic_id: int, body: schemas.EpicUpdate, db: Session = Depends(get_db)):
    """Edit title, description, priority or the extra repos (`repo_ids`). Does not change status."""
    epic = _call(service.update_epic, db, _call(service.get_epic, db, epic_id), body)
    _emit("epic.updated", epic.project_id, id=epic.id)
    return _detail(db, epic)


@router.patch("/epics/{epic_id}/archive", response_model=schemas.EpicDetail, tags=["epics"],
              summary="Archive or unarchive an epic")
def archive_epic(epic_id: int, body: schemas.EpicArchive, db: Session = Depends(get_db)):
    """Hide an epic from the project board (nothing is deleted). Archived epics stay readable and can be restored."""
    epic = service.set_epic_archived(db, _call(service.get_epic, db, epic_id), body.archived)
    _emit("epic.updated", epic.project_id, id=epic.id, archived=bool(epic.archived))
    return _detail(db, epic)


@router.delete("/epics/{epic_id}", status_code=204, tags=["epics"], summary="Delete epic")
def delete_epic(epic_id: int, db: Session = Depends(get_db)):
    """Delete an epic with its tasks. Git branches are not removed."""
    epic = _call(service.get_epic, db, epic_id)
    pid = epic.project_id
    db.delete(epic)
    db.commit()
    knowledge.on_epic_deleted(epic_id)
    _emit("epic.deleted", pid, id=epic_id)


@router.patch("/epics/{epic_id}/status", response_model=schemas.EpicOut, tags=["epics"], summary="Change epic status")
def change_epic_status(epic_id: int, body: schemas.EpicStatusChange, db: Session = Depends(get_db)):
    """Move an epic between TODO / IN_PROGRESS / DONE. DONE requires every task to be DONE.
    The epic moves to IN_PROGRESS automatically when its first task starts."""
    epic = _call(service.change_epic_status, db, _call(service.get_epic, db, epic_id), body.status)
    _emit("epic.updated", epic.project_id, id=epic.id)
    return epic


@router.get("/epics/{epic_id}/context", response_model=schemas.AgentContext, tags=["context"],
            summary="Read the full context for an epic")
def read_epic_context(epic_id: int, db: Session = Depends(get_db)):
    """Global + project context, the epic's description and its repos (with paths). Call this first
    when you start working on an epic."""
    return service.agent_context(db, _call(service.get_epic, db, epic_id))


# ---------- Tasks ----------
@router.get("/epics/{epic_id}/board", response_model=schemas.Board, tags=["tasks"], summary="Task board of an epic")
def get_board(epic_id: int, db: Session = Depends(get_db)):
    """Tasks grouped by status column. `ready_task_ids` lists TODO tasks you can start now, best first."""
    return service.build_board(db, _call(service.get_epic, db, epic_id))


@router.get("/epics/{epic_id}/tasks", response_model=List[schemas.TaskOut], tags=["tasks"], summary="List tasks")
def list_tasks(epic_id: int, status: Optional[TaskStatus] = None, db: Session = Depends(get_db)):
    """Flat list of the epic's tasks, optionally filtered by status."""
    tasks = _call(service.get_epic, db, epic_id).tasks
    return [t for t in tasks if status is None or t.status == status]


@router.post("/epics/{epic_id}/tasks", response_model=schemas.TaskOut, status_code=201, tags=["tasks"],
             summary="Create task")
def create_task(epic_id: int, body: schemas.TaskCreate, db: Session = Depends(get_db)):
    """Create a task in an epic. Break the epic down: define scope, implement, test... Provide clear
    acceptance_criteria and depends_on (task IDs in this epic)."""
    epic = _call(service.get_epic, db, epic_id)
    task = _call(service.create_task, db, epic, body)
    _emit("task.created", epic.project_id, id=task.id, epic_id=epic.id)
    return task


@router.get("/tasks/{task_id}", response_model=schemas.TaskDetail, tags=["tasks"], summary="Get task with notes")
def get_task(task_id: int, db: Session = Depends(get_db)):
    """Full task including its execution notes."""
    return _call(service.get_task, db, task_id)


@router.patch("/tasks/{task_id}", response_model=schemas.TaskOut, tags=["tasks"], summary="Edit task")
def update_task(task_id: int, body: schemas.TaskUpdate, db: Session = Depends(get_db)):
    """Edit title, description, priority, acceptance criteria or dependencies. Does not change status."""
    task = _call(service.update_task, db, _call(service.get_task, db, task_id), body)
    _emit("task.updated", task.epic.project_id, id=task.id, epic_id=task.epic_id)
    return task


@router.delete("/tasks/{task_id}", status_code=204, tags=["tasks"], summary="Delete task")
def delete_task(task_id: int, db: Session = Depends(get_db)):
    """Delete a task and its notes."""
    task = _call(service.get_task, db, task_id)
    pid, eid = task.epic.project_id, task.epic_id
    db.delete(task)
    db.commit()
    _emit("task.deleted", pid, id=task_id, epic_id=eid)


@router.patch("/tasks/{task_id}/status", response_model=schemas.TaskOut, tags=["tasks"], summary="Change task status")
def change_status(task_id: int, body: schemas.StatusChange, db: Session = Depends(get_db)):
    """Move a task between columns. Cannot set DONE (use approve). IN_PROGRESS needs all dependencies DONE.
    BLOCKED needs a reason. IN_REVIEW runs the verify command of the epic's repos and fails if they fail.
    When finished, move to IN_REVIEW and wait for human approval."""
    task = _call(service.get_task, db, task_id)
    if body.status == TaskStatus.IN_REVIEW and task.status != TaskStatus.IN_REVIEW:
        _call(workspace_service.verify_for_review, db, task)
    task = _call(service.change_status, db, task, body)
    _emit("task.status_changed", task.epic.project_id, id=task.id, epic_id=task.epic_id, status=task.status.value)
    return task


@router.post("/tasks/{task_id}/approve", response_model=schemas.TaskOut, tags=["tasks"],
             summary="Approve task (human only)")
def approve_task(task_id: int, db: Session = Depends(get_db)):
    """HUMAN ACTION from the UI: moves an IN_REVIEW task to DONE. Agents must not call this endpoint."""
    task = _call(service.approve_task, db, _call(service.get_task, db, task_id))
    _emit("task.status_changed", task.epic.project_id, id=task.id, epic_id=task.epic_id, status=task.status.value)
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
    _emit("task.note_added", task.epic.project_id, id=task.id, epic_id=task.epic_id, note_id=note.id)
    return note


@router.get("/epics/{epic_id}/journal", response_model=List[schemas.EpicNoteOut], tags=["journal"],
            summary="Epic journal")
def list_journal(epic_id: int, db: Session = Depends(get_db)):
    """Team notes about the epic (decisions, achievements, discarded ideas), oldest first."""
    _call(service.get_epic, db, epic_id)
    return service.list_epic_notes(db, epic_id)


@router.post("/epics/{epic_id}/journal", response_model=schemas.EpicNoteOut, status_code=201, tags=["journal"],
             summary="Add a journal entry")
def add_journal(epic_id: int, body: schemas.EpicNoteIn, db: Session = Depends(get_db)):
    epic = _call(service.get_epic, db, epic_id)
    note = _call(service.add_epic_note, db, epic, body)
    _emit("epic.journal_changed", epic.project_id, id=epic_id)
    return note


@router.patch("/epics/{epic_id}/journal/{note_id}", response_model=schemas.EpicNoteOut, tags=["journal"],
              summary="Edit a journal entry")
def update_journal(epic_id: int, note_id: int, body: schemas.EpicNoteUpdate, db: Session = Depends(get_db)):
    epic = _call(service.get_epic, db, epic_id)
    note = _call(service.update_epic_note, db, _call(service.get_epic_note, db, epic_id, note_id), body)
    _emit("epic.journal_changed", epic.project_id, id=epic_id)
    return note


@router.delete("/epics/{epic_id}/journal/{note_id}", status_code=204, tags=["journal"], summary="Delete a journal entry")
def delete_journal(epic_id: int, note_id: int, db: Session = Depends(get_db)):
    epic = _call(service.get_epic, db, epic_id)
    _call(service.delete_epic_note, db, _call(service.get_epic_note, db, epic_id, note_id))
    _emit("epic.journal_changed", epic.project_id, id=epic_id)


# ---------- Real-time ----------
@router.get("/events", tags=["events"], summary="Server-Sent Events stream",
            response_class=StreamingResponse)
async def events(project_id: Optional[int] = Query(None, description="Only events for this project.")):
    """SSE stream of changes (project.*, epic.*, task.*, repo.changed, context.updated, workspace.updated).
    Used by the UI for live updates."""
    return StreamingResponse(bus.subscribe(project_id), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
