"""Kanban business rules. Independent from FastAPI so it can be reused/tested alone."""
import re
from typing import Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.modules.kanban import schemas
from app.modules.kanban.models import (
    Epic,
    EpicNote,
    EpicRepo,
    EpicStatus,
    Priority,
    Project,
    Setting,
    Task,
    TaskDependency,
    TaskNote,
    TaskStatus,
)
from app.modules.repos.models import Repo

GLOBAL_CONTEXT_KEY = "global_context"
EPIC_NOTES_IN_CONTEXT = 30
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


def epic_repos(db: Session, epic: Epic) -> List[Repo]:
    """Project's primary repo first, then the epic's extra repos."""
    primary = epic.project.repo
    extras = [db.get(Repo, i) for i in epic.repo_ids if i != primary.id]
    return [primary] + [r for r in extras if r]


def agent_context(db: Session, epic: Epic) -> schemas.AgentContext:
    project = epic.project
    repos = epic_repos(db, epic)
    g = get_global_context(db)
    repo_lines = "\n".join("- {}{}: `{}`{}".format(
        r.name, " (primary)" if i == 0 else "", r.path,
        " — verify: `{}`".format(r.verify_command) if r.verify_command else "") for i, r in enumerate(repos))
    combined = (
        "# Global context\n\n{g}\n\n# Project: {pn}\n\n{pc}\n\n# Epic #{eid}: {et}\n\n{ed}\n\n# Repositories\n\n{rl}\n"
    ).format(g=g, pn=project.name, pc=project.context_md, eid=epic.id, et=epic.title, ed=epic.description, rl=repo_lines)
    notes = list_epic_notes(db, epic.id)[-EPIC_NOTES_IN_CONTEXT:]
    if notes:
        combined += "\n# Epic journal (decisions by the team; respect them, do not redo what was discarded)\n\n" + "\n".join(
            "- [{}] {}".format(n.kind, " ".join(n.content.split())) for n in notes) + "\n"
    return schemas.AgentContext(
        global_context=g, project_context=project.context_md, epic_title=epic.title,
        epic_description=epic.description, repos=[schemas.RepoOut.model_validate(r) for r in repos],
        combined=combined,
    )


# ---------- Projects ----------
def get_project(db: Session, project_id: int) -> Project:
    project = db.get(Project, project_id)
    if not project:
        raise NotFound("Project {} not found".format(project_id))
    return project


def _require_repo(db: Session, repo_id: int) -> None:
    if not db.get(Repo, repo_id):
        raise Conflict("Repo {} is not registered (see GET /api/repos)".format(repo_id))


def create_project(db: Session, data: schemas.ProjectCreate) -> Project:
    _require_repo(db, data.repo_id)
    project = Project(**data.model_dump())
    db.add(project)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise Conflict("A project named '{}' already exists".format(data.name))
    return project


def update_project(db: Session, project: Project, data: schemas.ProjectUpdate) -> Project:
    changes = {k: v for k, v in data.model_dump(exclude_unset=True).items() if v is not None}
    if "repo_id" in changes:
        _require_repo(db, changes["repo_id"])
    for k, v in changes.items():
        setattr(project, k, v)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise Conflict("A project with that name already exists")
    db.refresh(project)
    return project


def epic_counts(project: Project) -> Dict[str, int]:
    counts = {s.value: 0 for s in EpicStatus}
    for e in project.epics:
        if e.archived:
            continue
        counts[e.status.value] += 1
    return counts


# ---------- Epics ----------
def get_epic(db: Session, epic_id: int) -> Epic:
    epic = db.get(Epic, epic_id)
    if not epic:
        raise NotFound("Epic {} not found".format(epic_id))
    return epic


def _set_epic_repos(db: Session, epic: Epic, repo_ids: List[int]) -> None:
    ids = sorted(set(repo_ids) - {epic.project.repo_id})
    for rid in ids:
        _require_repo(db, rid)
    epic.repo_links = [EpicRepo(repo_id=r) for r in ids]


_BRANCH_RE = re.compile(r"^(?!/)(?!.*(//|\.\.|@\{|\.lock(/|$)|/$|\.$))[A-Za-z0-9._/-]+$")


def _clean_branch(name: Optional[str]) -> Optional[str]:
    """Normalize a user-given git branch name; '' means 'not set'."""
    name = (name or "").strip()
    if not name:
        return None
    if not _BRANCH_RE.match(name) or name.startswith("-") or name.endswith("/"):
        raise Conflict("Invalid branch name '{}': use letters, digits, '.', '_', '-' and '/'".format(name))
    return name


def create_epic(db: Session, project: Project, data: schemas.EpicCreate) -> Epic:
    branch = _clean_branch(data.branch_name)
    epic = Epic(project_id=project.id, title=data.title, description=data.description, priority=data.priority,
                branch_name=branch)
    db.add(epic)
    db.flush()
    try:
        _set_epic_repos(db, epic, data.repo_ids)
    except Conflict:
        db.rollback()
        raise
    db.commit()
    return epic


def update_epic(db: Session, epic: Epic, data: schemas.EpicUpdate) -> Epic:
    changes = data.model_dump(exclude_unset=True)
    repo_ids = changes.pop("repo_ids", None)
    if "branch_name" in changes:
        from app.modules.workspace.models import EpicBranch
        new = _clean_branch(changes.pop("branch_name"))
        if new != epic.branch_name:
            if db.scalar(select(EpicBranch.epic_id).where(EpicBranch.epic_id == epic.id).limit(1)):
                raise Conflict("The epic branch is already created; its name can no longer be changed")
            epic.branch_name = new
    for k, v in changes.items():
        if v is not None:
            setattr(epic, k, v)
    if repo_ids is not None:
        try:
            _set_epic_repos(db, epic, repo_ids)
        except Conflict:
            db.rollback()
            raise
    db.commit()
    return epic


def change_epic_status(db: Session, epic: Epic, status: EpicStatus) -> Epic:
    if status == EpicStatus.DONE:
        pending = [t.id for t in epic.tasks if t.status != TaskStatus.DONE]
        if pending:
            raise Conflict("Cannot close the epic: tasks not DONE: {}".format(pending))
    epic.status = status
    db.commit()
    return epic


def set_epic_archived(db: Session, epic: Epic, archived: bool) -> Epic:
    epic.archived = archived
    db.commit()
    return epic


def build_epic_board(project: Project, archived: bool = False) -> schemas.EpicBoard:
    columns: Dict[EpicStatus, List[Epic]] = {s: [] for s in EpicStatus}
    for e in sorted(project.epics, key=lambda e: (PRIORITY_ORDER[e.priority], e.id)):
        if bool(e.archived) == archived:
            columns[e.status].append(e)
    return schemas.EpicBoard(
        project_id=project.id,
        archived_count=sum(1 for e in project.epics if e.archived),
        columns={s: [schemas.EpicOut.model_validate(e) for e in es] for s, es in columns.items()},
    )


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
        if not dep or dep.epic_id != task.epic_id:
            raise Conflict("Dependency {} does not exist in this epic".format(dep_id))
    if task.id is not None and _would_cycle(db, task.id, deps):
        raise Conflict("Dependencies would create a cycle")
    task.dependencies = [TaskDependency(depends_on_id=d) for d in deps]


def create_task(db: Session, epic: Epic, data: schemas.TaskCreate) -> Task:
    task = Task(epic_id=epic.id, **data.model_dump(exclude={"depends_on"}))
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
        if v is not None:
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
        if task.epic.status == EpicStatus.TODO:
            task.epic.status = EpicStatus.IN_PROGRESS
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


def list_epic_notes(db: Session, epic_id: int) -> List[EpicNote]:
    return list(db.scalars(select(EpicNote).where(EpicNote.epic_id == epic_id).order_by(EpicNote.id)))


def _check_kind(kind: str) -> None:
    if kind not in schemas.EPIC_NOTE_KINDS:
        raise Conflict("Invalid kind '{}': use one of {}.".format(kind, ", ".join(schemas.EPIC_NOTE_KINDS)))


def get_epic_note(db: Session, epic_id: int, note_id: int) -> EpicNote:
    note = db.get(EpicNote, note_id)
    if not note or note.epic_id != epic_id:
        raise NotFound("Note {} not found in epic {}".format(note_id, epic_id))
    return note


def add_epic_note(db: Session, epic: Epic, data: schemas.EpicNoteIn) -> EpicNote:
    _check_kind(data.kind)
    note = EpicNote(epic_id=epic.id, **data.model_dump())
    db.add(note)
    db.commit()
    return note


def update_epic_note(db: Session, note: EpicNote, data: schemas.EpicNoteUpdate) -> EpicNote:
    if data.kind is not None:
        _check_kind(data.kind)
        note.kind = data.kind
    if data.content is not None:
        note.content = data.content
    db.commit()
    return note


def delete_epic_note(db: Session, note: EpicNote) -> None:
    db.delete(note)
    db.commit()


def build_board(db: Session, epic: Epic) -> schemas.Board:
    columns: Dict[TaskStatus, List[Task]] = {s: [] for s in TaskStatus}
    for t in epic.tasks:
        columns[t.status].append(t)
    ready = [t for t in columns[TaskStatus.TODO] if not _unmet_dependencies(db, t)]
    ready.sort(key=lambda t: (PRIORITY_ORDER[t.priority], t.id))
    return schemas.Board(
        epic_id=epic.id,
        columns={s: [schemas.TaskOut.model_validate(t) for t in ts] for s, ts in columns.items()},
        ready_task_ids=[t.id for t in ready],
    )
