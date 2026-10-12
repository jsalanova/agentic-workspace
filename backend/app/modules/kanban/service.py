"""Kanban business rules. Independent from FastAPI so it can be reused/tested alone."""
from typing import Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.modules.kanban import schemas
from app.modules.kanban.models import (
    Priority,
    Project,
    Setting,
    Task,
    TaskDependency,
    TaskNote,
    TaskStatus,
)

GLOBAL_CONTEXT_KEY = "global_context"
PRIORITY_ORDER = {Priority.CRITICAL: 0, Priority.HIGH: 1, Priority.MEDIUM: 2, Priority.LOW: 3}


class NotFound(Exception):
    pass


class Conflict(Exception):
    pass


# ---------- Context ----------
def get_global_context(db: Session) -> str:
    row = db.get(Setting, GLOBAL_CONTEXT_KEY)
    return row.value if row else ""


def set_global_context(db: Session, content: str) -> str:
    row = db.get(Setting, GLOBAL_CONTEXT_KEY) or Setting(key=GLOBAL_CONTEXT_KEY)
    row.value = content
    db.add(row)
    db.commit()
    return content


def agent_context(db: Session, project: Project) -> schemas.AgentContext:
    g, p = get_global_context(db), project.context_md
    combined = "# Global context\n\n{}\n\n# Project context: {}\n\n{}".format(g, project.name, p)
    return schemas.AgentContext(global_context=g, project_context=p, combined=combined)


# ---------- Projects ----------
def get_project(db: Session, project_id: int) -> Project:
    project = db.get(Project, project_id)
    if not project:
        raise NotFound("Project {} not found".format(project_id))
    return project


def create_project(db: Session, data: schemas.ProjectCreate) -> Project:
    project = Project(**data.model_dump())
    db.add(project)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise Conflict("A project named '{}' already exists".format(data.name))
    return project


def update_project(db: Session, project: Project, data: schemas.ProjectUpdate) -> Project:
    for k, v in data.model_dump(exclude_unset=True).items():
        if v is not None:
            setattr(project, k, v)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise Conflict("A project with that name already exists")
    return project


def task_counts(project: Project) -> Dict[str, int]:
    counts = {s.value: 0 for s in TaskStatus}
    for t in project.tasks:
        counts[t.status.value] += 1
    return counts


# ---------- Tasks ----------
def get_task(db: Session, task_id: int) -> Task:
    task = db.get(Task, task_id)
    if not task:
        raise NotFound("Task {} not found".format(task_id))
    return task


def _would_cycle(db: Session, task_id: int, new_deps: List[int]) -> bool:
    edges: Dict[int, List[int]] = {}
    for d in db.scalars(select(TaskDependency)):
        edges.setdefault(d.task_id, []).append(d.depends_on_id)
    edges[task_id] = list(new_deps)
    seen, stack = set(), list(new_deps)
    while stack:
        n = stack.pop()
        if n == task_id:
            return True
        if n not in seen:
            seen.add(n)
            stack.extend(edges.get(n, []))
    return False


def _set_dependencies(db: Session, task: Task, deps: List[int]) -> None:
    deps = sorted(set(deps))
    for dep_id in deps:
        dep = db.get(Task, dep_id)
        if not dep or dep.project_id != task.project_id:
            raise Conflict("Dependency {} does not exist in this project".format(dep_id))
    if task.id is not None and _would_cycle(db, task.id, deps):
        raise Conflict("Dependencies would create a cycle")
    task.dependencies = [TaskDependency(depends_on_id=d) for d in deps]


def create_task(db: Session, project: Project, data: schemas.TaskCreate) -> Task:
    payload = data.model_dump(exclude={"depends_on"})
    task = Task(project_id=project.id, **payload)
    db.add(task)
    db.flush()
    try:
        _set_dependencies(db, task, data.depends_on)
    except Conflict:
        db.rollback()
        raise
    db.commit()
    return task


def update_task(db: Session, task: Task, data: schemas.TaskUpdate) -> Task:
    changes = data.model_dump(exclude_unset=True)
    deps = changes.pop("depends_on", None)
    for k, v in changes.items():
        if v is not None or k == "branch":
            setattr(task, k, v)
    if deps is not None:
        try:
            _set_dependencies(db, task, deps)
        except Conflict:
            db.rollback()
            raise
    db.commit()
    return task


def _unmet_dependencies(db: Session, task: Task) -> List[int]:
    return [
        d.depends_on_id
        for d in task.dependencies
        if db.get(Task, d.depends_on_id).status != TaskStatus.DONE
    ]


def change_status(db: Session, task: Task, data: schemas.StatusChange) -> Task:
    new = data.status
    if new == TaskStatus.DONE:
        raise Conflict("Agents cannot set DONE. A human must approve via POST /api/tasks/{id}/approve")
    if new == TaskStatus.IN_PROGRESS:
        unmet = _unmet_dependencies(db, task)
        if unmet:
            raise Conflict("Cannot start: dependencies not DONE: {}".format(unmet))
    if new == TaskStatus.BLOCKED and not data.reason:
        raise Conflict("A 'reason' is required when status is BLOCKED")
    task.status = new
    task.blocked_reason = data.reason if new == TaskStatus.BLOCKED else None
    db.commit()
    return task


def approve_task(db: Session, task: Task) -> Task:
    if task.status != TaskStatus.IN_REVIEW:
        raise Conflict("Only tasks IN_REVIEW can be approved (current: {})".format(task.status.value))
    task.status = TaskStatus.DONE
    task.blocked_reason = None
    db.commit()
    return task


def add_note(db: Session, task: Task, data: schemas.NoteCreate) -> TaskNote:
    note = TaskNote(task_id=task.id, **data.model_dump())
    db.add(note)
    db.commit()
    return note


def build_board(db: Session, project: Project) -> schemas.Board:
    tasks = db.scalars(select(Task).where(Task.project_id == project.id).order_by(Task.id)).all()
    columns: Dict[TaskStatus, List[Task]] = {s: [] for s in TaskStatus}
    for t in tasks:
        columns[t.status].append(t)
    ready = [t for t in columns[TaskStatus.TODO] if not _unmet_dependencies(db, t)]
    ready.sort(key=lambda t: (PRIORITY_ORDER[t.priority], t.id))
    return schemas.Board(
        project_id=project.id,
        columns={s: [schemas.TaskOut.model_validate(t) for t in ts] for s, ts in columns.items()},
        ready_task_ids=[t.id for t in ready],
    )
