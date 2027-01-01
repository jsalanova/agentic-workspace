from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.events import bus
from app.modules.kanban import activity, learnings, schemas, service
from app.modules.knowledge import service as knowledge
from app.modules.skills import service as skills
from app.modules.kanban.models import Project, ProjectStatus, Subtask, SubtaskStatus
from app.modules.repos.schemas import RepoOut
from app.modules.workspace import quality, service as workspace_service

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
    """List projects. A project is backed by one primary repo and holds a board of tasks."""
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
    """Project details including its context and task counts per status."""
    p = _call(service.get_project, db, project_id)
    return schemas.ProjectDetail(**schemas.ProjectOut.model_validate(p).model_dump(),
                                 context_md=p.context_md, task_counts=service.task_counts(p))


@router.patch("/projects/{project_id}", response_model=schemas.ProjectOut, tags=["projects"], summary="Update project")
def update_project(project_id: int, body: schemas.ProjectUpdate, db: Session = Depends(get_db)):
    """Rename, change description, primary repo, or archive a project."""
    p = _call(service.update_project, db, _call(service.get_project, db, project_id), body)
    _emit("project.updated", p.id, id=p.id)
    return p


@router.delete("/projects/{project_id}", status_code=204, tags=["projects"], summary="Delete project")
def delete_project(project_id: int, db: Session = Depends(get_db)):
    """Permanently delete a project with all its tasks and subtasks (repo files are untouched). Prefer archiving."""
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
    knowledge.on_project_context_written(p)
    _emit("context.updated", p.id)
    return {"content": p.context_md}


# ---------- Tasks ----------
@router.get("/projects/{project_id}/board", response_model=schemas.TaskBoard, tags=["tasks"],
            summary="Task board of a project")
def get_task_board(project_id: int, archived: bool = Query(False, description="Show archived tasks instead."),
                   db: Session = Depends(get_db)):
    """Tasks of the project grouped by status (TODO, IN_PROGRESS, DONE), highest priority first.
    Archived tasks are hidden unless `archived=true`."""
    project = _call(service.get_project, db, project_id)
    service.auto_archive_done(db, project)
    return service.build_task_board(project, archived)


@router.get("/projects/{project_id}/tasks", response_model=List[schemas.TaskOut], tags=["tasks"], summary="List tasks")
def list_tasks(project_id: int, db: Session = Depends(get_db)):
    """Flat list of the project's tasks."""
    return _call(service.get_project, db, project_id).tasks


@router.post("/projects/{project_id}/tasks", response_model=schemas.TaskOut, status_code=201, tags=["tasks"],
             summary="Create task")
def create_task(project_id: int, body: schemas.TaskCreate, db: Session = Depends(get_db)):
    """Create a task (a feature) in a project. `repo_ids` are EXTRA repos besides the project's primary one.
    If `template_id` is supplied, its pre-wired skills and starter subtasks can be applied automatically;
    otherwise the task starts with every skill enabled in the project."""
    project = _call(service.get_project, db, project_id)
    task = _call(service.create_task, db, project, body)
    applied_template_skills = False
    if body.template_id is not None and body.apply_template_skills:
        from app.modules.skills.models import Skill
        from app.modules.templates.models import TaskTemplate
        tpl = db.get(TaskTemplate, body.template_id)
        if tpl and tpl.default_skills:
            matched = list(db.scalars(select(Skill.id).where(Skill.name.in_(tpl.default_skills))))
            if matched:
                skills.set_task_skills(db, task, matched)
                applied_template_skills = True
    if not applied_template_skills:
        skills.assign_defaults(db, task)
    _emit("task.created", project_id, id=task.id)
    return task


def _detail(db: Session, task) -> schemas.TaskDetail:
    branches = workspace_service._branches(db, task)
    repos_out = []
    for r in service.task_repos(db, task):
        b = branches.get(r.id)
        item = RepoOut.model_validate(r)
        if b and b.worktree_path:
            item.worktree_path = b.worktree_path
        repos_out.append(item)
    return schemas.TaskDetail(
        **schemas.TaskOut.model_validate(task).model_dump(),
        repos=repos_out,
        use_worktrees=bool(task.project.use_worktrees),
    )


@router.get("/tasks/{task_id}", response_model=schemas.TaskDetail, tags=["tasks"], summary="Get task")
def get_task(task_id: int, db: Session = Depends(get_db)):
    """Task with its subtask counts and all its repos."""
    return _detail(db, _call(service.get_task, db, task_id))


@router.patch("/tasks/{task_id}", response_model=schemas.TaskDetail, tags=["tasks"], summary="Edit task")
def update_task(task_id: int, body: schemas.TaskUpdate, db: Session = Depends(get_db)):
    """Edit title, description, priority or the extra repos (`repo_ids`). Does not change status."""
    task = _call(service.update_task, db, _call(service.get_task, db, task_id), body)
    _emit("task.updated", task.project_id, id=task.id)
    return _detail(db, task)


@router.patch("/tasks/{task_id}/archive", response_model=schemas.TaskDetail, tags=["tasks"],
              summary="Archive or unarchive a task")
def archive_task(task_id: int, body: schemas.TaskArchive, db: Session = Depends(get_db)):
    """Hide a task from the project board (nothing is deleted). Archived tasks stay readable and can be restored.
    When archiving, clean isolated worktrees are pruned automatically to reclaim disk space."""
    task = service.set_task_archived(db, _call(service.get_task, db, task_id), body.archived)
    if body.archived:
        try:
            workspace_service.cleanup_worktrees(db, task, force=False)
        except service.Conflict:
            pass  # never discard uncommitted work automatically
    _emit("task.updated", task.project_id, id=task.id, archived=bool(task.archived))
    return _detail(db, task)


@router.delete("/tasks/{task_id}", status_code=204, tags=["tasks"], summary="Delete task")
def delete_task(task_id: int, db: Session = Depends(get_db)):
    """Delete a task with its subtasks. Git branches are not removed."""
    task = _call(service.get_task, db, task_id)
    pid = task.project_id
    db.delete(task)
    db.commit()
    knowledge.on_task_deleted(task_id)
    _emit("task.deleted", pid, id=task_id)


@router.patch("/tasks/{task_id}/status", response_model=schemas.TaskOut, tags=["tasks"], summary="Change task status")
def change_task_status(task_id: int, body: schemas.TaskStatusChange, db: Session = Depends(get_db)):
    """Move a task between TODO / IN_PROGRESS / DONE. DONE requires every subtask to be DONE.
    When moving to DONE, clean isolated worktrees are pruned automatically (branches & commits stay intact)."""
    task = _call(service.change_task_status, db, _call(service.get_task, db, task_id), body.status)
    if body.status.value == "DONE":
        try:
            workspace_service.cleanup_worktrees(db, task, force=False)
        except service.Conflict:
            pass  # keep dirty worktrees intact until user commits or explicitly forces cleanup
    _emit("task.updated", task.project_id, id=task.id)
    return task


@router.get("/tasks/{task_id}/context", response_model=schemas.AgentContext, tags=["context"],
            summary="Read the full context for a task")
def read_task_context(task_id: int, db: Session = Depends(get_db)):
    """Global + project context, the task's description and its repos (with paths). Call this first
    when you start working on a task."""
    return service.agent_context(db, _call(service.get_task, db, task_id))


# ---------- Subtasks ----------
@router.get("/tasks/{task_id}/board", response_model=schemas.Board, tags=["subtasks"], summary="Subtask board of a task")
def get_board(task_id: int, db: Session = Depends(get_db)):
    """Subtasks grouped by status column. `ready_subtask_ids` lists TODO subtasks you can start now, best first."""
    return service.build_board(db, _call(service.get_task, db, task_id))


@router.get("/tasks/{task_id}/subtasks", response_model=List[schemas.SubtaskOut], tags=["subtasks"], summary="List subtasks")
def list_subtasks(task_id: int, status: Optional[SubtaskStatus] = None, db: Session = Depends(get_db)):
    """Flat list of the task's subtasks, optionally filtered by status."""
    subtasks = _call(service.get_task, db, task_id).subtasks
    return [t for t in subtasks if status is None or t.status == status]


@router.post("/tasks/{task_id}/subtasks", response_model=schemas.SubtaskOut, status_code=201, tags=["subtasks"],
             summary="Create subtask")
def create_subtask(task_id: int, body: schemas.SubtaskCreate, db: Session = Depends(get_db)):
    """Create a subtask in a task. Break the task down: define scope, implement, test... Provide clear
    acceptance_criteria and depends_on (subtask IDs in this task)."""
    task = _call(service.get_task, db, task_id)
    subtask = _call(service.create_subtask, db, task, body)
    _emit("subtask.created", task.project_id, id=subtask.id, task_id=task.id)
    return subtask


@router.get("/subtasks/{subtask_id}", response_model=schemas.SubtaskDetail, tags=["subtasks"], summary="Get subtask with notes")
def get_subtask(subtask_id: int, db: Session = Depends(get_db)):
    """Full subtask including its execution notes."""
    return _call(service.get_subtask, db, subtask_id)


@router.patch("/subtasks/{subtask_id}", response_model=schemas.SubtaskOut, tags=["subtasks"], summary="Edit subtask")
def update_subtask(subtask_id: int, body: schemas.SubtaskUpdate, db: Session = Depends(get_db)):
    """Edit title, description, priority, acceptance criteria or dependencies. Does not change status."""
    subtask = _call(service.update_subtask, db, _call(service.get_subtask, db, subtask_id), body)
    _emit("subtask.updated", subtask.task.project_id, id=subtask.id, task_id=subtask.task_id)
    return subtask


@router.delete("/subtasks/{subtask_id}", status_code=204, tags=["subtasks"], summary="Delete subtask")
def delete_subtask(subtask_id: int, db: Session = Depends(get_db)):
    """Delete a subtask and its notes."""
    subtask = _call(service.get_subtask, db, subtask_id)
    pid, eid = subtask.task.project_id, subtask.task_id
    db.delete(subtask)
    db.commit()
    _emit("subtask.deleted", pid, id=subtask_id, task_id=eid)


@router.patch("/subtasks/{subtask_id}/status", response_model=schemas.SubtaskOut, tags=["subtasks"], summary="Change subtask status")
def change_status(subtask_id: int, body: schemas.StatusChange, db: Session = Depends(get_db)):
    """Move a subtask between columns. Cannot set DONE (use approve). IN_PROGRESS needs all dependencies DONE.
    BLOCKED needs a reason. IN_REVIEW runs the verify command of the task's repos and fails if they fail.
    When finished, move to IN_REVIEW and wait for human approval."""
    subtask = _call(service.get_subtask, db, subtask_id)
    if body.status == SubtaskStatus.IN_REVIEW and subtask.status != SubtaskStatus.IN_REVIEW:
        _call(workspace_service.verify_for_review, db, subtask)
    subtask = _call(service.change_status, db, subtask, body)
    _emit("subtask.status_changed", subtask.task.project_id, id=subtask.id, task_id=subtask.task_id, status=subtask.status.value)
    return subtask


@router.post("/subtasks/{subtask_id}/approve", response_model=schemas.SubtaskOut, tags=["subtasks"],
             summary="Approve subtask (human only)")
def approve_subtask(subtask_id: int, db: Session = Depends(get_db)):
    """HUMAN ACTION from the UI: moves an IN_REVIEW subtask to DONE. Agents must not call this endpoint."""
    subtask = _call(service.get_subtask, db, subtask_id)
    if subtask.status == SubtaskStatus.IN_REVIEW:
        _call(quality.require_approval, db, subtask.task)
    subtask = _call(service.approve_subtask, db, subtask)
    _emit("subtask.status_changed", subtask.task.project_id, id=subtask.id, task_id=subtask.task_id, status=subtask.status.value)
    return subtask


@router.post("/subtasks/{subtask_id}/request-changes", response_model=schemas.SubtaskOut, tags=["subtasks"])
def request_changes(subtask_id: int, body: schemas.ReviewFeedback, db: Session = Depends(get_db)):
    """Return a subtask to the Executor's queue with human feedback."""
    subtask = _call(service.request_changes, db, _call(service.get_subtask, db, subtask_id), body)
    _emit("subtask.status_changed", subtask.task.project_id, id=subtask.id, task_id=subtask.task_id, status=subtask.status.value)
    return subtask


@router.post("/subtasks/{subtask_id}/review-comments", response_model=schemas.NoteOut, tags=["notes"])
def review_comment(subtask_id: int, body: schemas.ReviewComment, db: Session = Depends(get_db)):
    subtask = _call(service.get_subtask, db, subtask_id)
    note = _call(workspace_service.review_comment, db, subtask, body)
    _emit("subtask.note_added", subtask.task.project_id, id=subtask.id, task_id=subtask.task_id, note_id=note.id)
    return note


@router.get("/subtasks/{subtask_id}/notes", response_model=List[schemas.NoteOut], tags=["notes"], summary="List notes")
def list_notes(subtask_id: int, db: Session = Depends(get_db)):
    """Execution log of a subtask, oldest first."""
    return _call(service.get_subtask, db, subtask_id).notes


@router.post("/subtasks/{subtask_id}/notes", response_model=schemas.NoteOut, status_code=201, tags=["notes"],
             summary="Add note")
def add_note(subtask_id: int, body: schemas.NoteCreate, db: Session = Depends(get_db)):
    """Log a step, finding or decision on the subtask. Do this after each meaningful action."""
    subtask = _call(service.get_subtask, db, subtask_id)
    note = service.add_note(db, subtask, body)
    _emit("subtask.note_added", subtask.task.project_id, id=subtask.id, task_id=subtask.task_id, note_id=note.id)
    return note


@router.get("/tasks/{task_id}/journal", response_model=List[schemas.TaskNoteOut], tags=["journal"],
            summary="Task journal")
def list_journal(task_id: int, db: Session = Depends(get_db)):
    """Team notes about the task (decisions, achievements, discarded ideas), oldest first."""
    _call(service.get_task, db, task_id)
    return service.list_task_notes(db, task_id)


@router.post("/tasks/{task_id}/journal", response_model=schemas.TaskNoteOut, status_code=201, tags=["journal"],
             summary="Add a journal entry")
def add_journal(task_id: int, body: schemas.TaskNoteIn, db: Session = Depends(get_db)):
    task = _call(service.get_task, db, task_id)
    note = _call(service.add_task_note, db, task, body)
    knowledge.on_task_note_written(db, note)
    _emit("task.journal_changed", task.project_id, id=task_id)
    return note


@router.patch("/tasks/{task_id}/journal/{note_id}", response_model=schemas.TaskNoteOut, tags=["journal"],
              summary="Edit a journal entry")
def update_journal(task_id: int, note_id: int, body: schemas.TaskNoteUpdate, db: Session = Depends(get_db)):
    task = _call(service.get_task, db, task_id)
    note = _call(service.update_task_note, db, _call(service.get_task_note, db, task_id, note_id), body)
    knowledge.on_task_note_written(db, note)
    _emit("task.journal_changed", task.project_id, id=task_id)
    return note


@router.delete("/tasks/{task_id}/journal/{note_id}", status_code=204, tags=["journal"], summary="Delete a journal entry")
def delete_journal(task_id: int, note_id: int, db: Session = Depends(get_db)):
    task = _call(service.get_task, db, task_id)
    _call(service.delete_task_note, db, _call(service.get_task_note, db, task_id, note_id))
    knowledge.on_task_note_deleted(note_id)
    _emit("task.journal_changed", task.project_id, id=task_id)


@router.get("/projects/{project_id}/activity", response_model=List[schemas.ActivityEvent], tags=["activity"],
            summary="Unified chronological activity feed of a project")
def get_project_activity(
    project_id: int,
    limit: int = Query(120, ge=1, le=500),
    db: Session = Depends(get_db),
):
    """Chronological timeline aggregating tasks, subtasks, notes, docs, git/verify runs, checkpoints, sessions and reviews."""
    return activity.project_activity(db, _call(service.get_project, db, project_id), limit=limit)


@router.get("/tasks/{task_id}/activity", response_model=List[schemas.ActivityEvent], tags=["activity"],
            summary="Unified chronological activity feed of a task")
def get_task_activity(
    task_id: int,
    limit: int = Query(120, ge=1, le=500),
    db: Session = Depends(get_db),
):
    """Chronological timeline aggregating subtasks, notes, docs, git/verify runs, checkpoints, sessions and reviews for one task."""
    return activity.task_activity(db, _call(service.get_task, db, task_id), limit=limit)


@router.get("/tasks/{task_id}/learnings", response_model=List[schemas.LearningProposal], tags=["learnings"],
            summary="Extract grounded retrospective learning proposals from a task's history")
def get_task_learnings(task_id: int, db: Session = Depends(get_db)):
    return learnings.extract_learnings(db, _call(service.get_task, db, task_id))


@router.post("/tasks/{task_id}/learnings/apply", response_model=schemas.LearningApplyOut, tags=["learnings"],
             summary="Promote a human-approved learning into a Knowledge Guide or Project Context")
def apply_task_learning(task_id: int, body: schemas.LearningApplyIn, db: Session = Depends(get_db)):
    task = _call(service.get_task, db, task_id)
    res = _call(learnings.apply_learning, db, task, body)
    _emit("context.updated" if body.target == "project_context" else "task.journal_changed", task.project_id, id=task.id)
    return res


# ---------- Real-time ----------
@router.get("/events", tags=["events"], summary="Server-Sent Events stream",
            response_class=StreamingResponse)
async def events(project_id: Optional[int] = Query(None, description="Only events for this project.")):
    """SSE stream of changes (project.*, task.*, subtask.*, repo.changed, context.updated, workspace.updated).
    Used by the UI for live updates."""
    return StreamingResponse(bus.subscribe(project_id), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
