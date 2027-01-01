"""Kanban business rules. Independent from FastAPI so it can be reused/tested alone."""
import re
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.modules.kanban import schemas
from app.modules.kanban.models import (
    Task,
    TaskNote,
    TaskRepo,
    TaskStatus,
    Priority,
    Project,
    Setting,
    Subtask,
    SubtaskDependency,
    SubtaskNote,
    SubtaskStatus,
)
from app.modules.repos.models import Repo

GLOBAL_CONTEXT_KEY = "global_context"
TASK_NOTES_IN_CONTEXT = 30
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


def task_repos(db: Session, task: Task) -> List[Repo]:
    """Project's primary repo first, then the task's extra repos."""
    primary = task.project.repo
    extras = [db.get(Repo, i) for i in task.repo_ids if i != primary.id]
    return [primary] + [r for r in extras if r]


def agent_context(db: Session, task: Task) -> schemas.AgentContext:
    from app.modules.workspace.models import TaskBranch
    project = task.project
    repos = task_repos(db, task)
    branches = {b.repo_id: b for b in db.scalars(select(TaskBranch).where(TaskBranch.task_id == task.id))}
    g = get_global_context(db)
    repo_outs = []
    lines = []
    for i, r in enumerate(repos):
        b = branches.get(r.id)
        wt = b.worktree_path if (b and b.worktree_path) else None
        effective = wt or r.path
        out = schemas.RepoOut.model_validate(r)
        out.worktree_path = wt
        repo_outs.append(out)
        lines.append("- {}{}: `{}`{}{}".format(
            r.name,
            " (primary)" if i == 0 else "",
            effective,
            " [isolated worktree]" if wt else "",
            " — verify: `{}`".format(r.verify_command) if r.verify_command else "",
        ))
    repo_lines = "\n".join(lines)
    combined = (
        "# Global context\n\n{g}\n\n# Project: {pn}\n\n{pc}\n\n# Task #{eid}: {et}\n\n{ed}\n\n# Repositories\n\n{rl}\n"
    ).format(g=g, pn=project.name, pc=project.context_md, eid=task.id, et=task.title, ed=task.description, rl=repo_lines)
    notes = list_task_notes(db, task.id)[-TASK_NOTES_IN_CONTEXT:]
    if notes:
        combined += "\n# Task journal (decisions by the team; respect them, do not redo what was discarded)\n\n" + "\n".join(
            "- [{}] {}".format(n.kind, " ".join(n.content.split())) for n in notes) + "\n"
    return schemas.AgentContext(
        global_context=g, project_context=project.context_md, task_title=task.title,
        task_description=task.description, repos=repo_outs,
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


def _require_task_template(db: Session, template_id: Optional[int]):
    if template_id is None:
        return None
    from app.modules.templates.models import TaskTemplate
    tpl = db.get(TaskTemplate, template_id)
    if not tpl:
        raise NotFound("Template {} not found".format(template_id))
    if (tpl.kind or "task") != "task":
        raise Conflict("Template '{}' is an initiative template, not a task template".format(tpl.name))
    return tpl


def create_project(db: Session, data: schemas.ProjectCreate) -> Project:
    _require_repo(db, data.repo_id)
    _require_task_template(db, data.default_template_id)
    project = Project(**data.model_dump())
    db.add(project)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise Conflict("A project named '{}' already exists".format(data.name))
    return project


def update_project(db: Session, project: Project, data: schemas.ProjectUpdate) -> Project:
    raw = data.model_dump(exclude_unset=True)
    if "default_template_id" in raw:
        tid = raw.pop("default_template_id")
        _require_task_template(db, tid)
        project.default_template_id = tid
    changes = {k: v for k, v in raw.items() if v is not None}
    if "quality_rules" in changes:
        changes["quality_rules"] = {**(project.quality_rules or {}), **changes["quality_rules"]}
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


def task_counts(project: Project) -> Dict[str, int]:
    counts = {s.value: 0 for s in TaskStatus}
    for e in project.tasks:
        if e.archived:
            continue
        counts[e.status.value] += 1
    return counts


# ---------- Tasks ----------
def get_task(db: Session, task_id: int) -> Task:
    task = db.get(Task, task_id)
    if not task:
        raise NotFound("Task {} not found".format(task_id))
    return task


def _set_task_repos(db: Session, task: Task, repo_ids: List[int]) -> None:
    ids = sorted(set(repo_ids) - {task.project.repo_id})
    for rid in ids:
        _require_repo(db, rid)
    task.repo_links = [TaskRepo(repo_id=r) for r in ids]


_BRANCH_RE = re.compile(r"^(?!/)(?!.*(//|\.\.|@\{|\.lock(/|$)|/$|\.$))[A-Za-z0-9._/-]+$")


def _clean_branch(name: Optional[str]) -> Optional[str]:
    """Normalize a user-given git branch name; '' means 'not set'."""
    name = (name or "").strip()
    if not name:
        return None
    if not _BRANCH_RE.match(name) or name.startswith("-") or name.endswith("/"):
        raise Conflict("Invalid branch name '{}': use letters, digits, '.', '_', '-' and '/'".format(name))
    return name


def _check_epic(db: Session, epic_id: Optional[int]) -> None:
    from app.modules.initiatives.models import Epic
    if epic_id is not None and not db.get(Epic, epic_id):
        raise NotFound("Epic {} not found.".format(epic_id))


def create_task(db: Session, project: Project, data: schemas.TaskCreate) -> Task:
    _check_epic(db, data.epic_id)
    tpl = _require_task_template(db, data.template_id)
    branch = _clean_branch(data.branch_name)
    task = Task(project_id=project.id, epic_id=data.epic_id, title=data.title, description=data.description, priority=data.priority,
                branch_name=branch)
    db.add(task)
    db.flush()
    try:
        _set_task_repos(db, task, data.repo_ids)
    except Conflict:
        db.rollback()
        raise
    if tpl and data.apply_template_subtasks and tpl.default_subtasks:
        for item in tpl.default_subtasks:
            title = str(item.get("title", "")).strip()
            if not title:
                continue
            prio_raw = str(item.get("priority") or "MEDIUM").upper()
            prio = Priority[prio_raw] if prio_raw in Priority.__members__ else Priority.MEDIUM
            db.add(Subtask(
                task_id=task.id,
                title=title[:300],
                description=str(item.get("description") or "").strip(),
                priority=prio,
            ))
    db.commit()
    db.refresh(task)
    return task


def update_task(db: Session, task: Task, data: schemas.TaskUpdate) -> Task:
    changes = data.model_dump(exclude_unset=True)
    repo_ids = changes.pop("repo_ids", None)
    if "epic_id" in changes:
        _check_epic(db, changes["epic_id"])
        task.epic_id = changes.pop("epic_id")
    if "branch_name" in changes:
        from app.modules.workspace.models import TaskBranch
        new = _clean_branch(changes.pop("branch_name"))
        if new != task.branch_name:
            if db.scalar(select(TaskBranch.task_id).where(TaskBranch.task_id == task.id).limit(1)):
                raise Conflict("The task branch is already created; its name can no longer be changed")
            task.branch_name = new
    for k, v in changes.items():
        if v is not None:
            setattr(task, k, v)
    if repo_ids is not None:
        try:
            _set_task_repos(db, task, repo_ids)
        except Conflict:
            db.rollback()
            raise
    db.commit()
    return task


def change_task_status(db: Session, task: Task, status: TaskStatus) -> Task:
    if status == TaskStatus.DONE:
        pending = [t.id for t in task.subtasks if t.status != SubtaskStatus.DONE]
        if pending:
            raise Conflict("Cannot close the task: subtasks not DONE: {}".format(pending))
    if status == TaskStatus.DONE and task.status != TaskStatus.DONE:
        task.done_at = datetime.now(timezone.utc).replace(tzinfo=None)
    elif status != TaskStatus.DONE:
        task.done_at = None
    task.status = status
    db.commit()
    return task


def set_task_archived(db: Session, task: Task, archived: bool) -> Task:
    task.archived = archived
    if not archived and task.status == TaskStatus.DONE:
        task.done_at = datetime.now(timezone.utc).replace(tzinfo=None)  # restored: gets a fresh grace period
    db.commit()
    return task


def auto_archive_done(db: Session, project: Project) -> int:
    """Archive the project's tasks that have been DONE for more than `auto_archive_done_days`."""
    days = settings.auto_archive_done_days
    if days <= 0:
        return 0
    limit = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=days)
    n = 0
    for t in project.tasks:
        if t.status == TaskStatus.DONE and not t.archived and (t.done_at or t.updated_at) < limit:
            t.archived = True
            n += 1
    if n:
        db.commit()
    return n


def build_task_board(project: Project, archived: bool = False) -> schemas.TaskBoard:
    columns: Dict[TaskStatus, List[Task]] = {s: [] for s in TaskStatus}
    for e in sorted(project.tasks, key=lambda e: (PRIORITY_ORDER[e.priority], e.id)):
        if bool(e.archived) == archived:
            columns[e.status].append(e)
    return schemas.TaskBoard(
        project_id=project.id,
        archived_count=sum(1 for e in project.tasks if e.archived),
        columns={s: [schemas.TaskOut.model_validate(e) for e in es] for s, es in columns.items()},
    )


# ---------- Subtasks ----------
def get_subtask(db: Session, subtask_id: int) -> Subtask:
    subtask = db.get(Subtask, subtask_id)
    if not subtask:
        raise NotFound("Subtask {} not found".format(subtask_id))
    return subtask


def _would_cycle(db: Session, subtask_id: int, new_deps: List[int]) -> bool:
    edges: Dict[int, List[int]] = {}
    for d in db.scalars(select(SubtaskDependency)):
        edges.setdefault(d.subtask_id, []).append(d.depends_on_id)
    edges[subtask_id] = list(new_deps)
    seen, stack = set(), list(new_deps)
    while stack:
        n = stack.pop()
        if n == subtask_id:
            return True
        if n not in seen:
            seen.add(n)
            stack.extend(edges.get(n, []))
    return False


def _set_dependencies(db: Session, subtask: Subtask, deps: List[int]) -> None:
    deps = sorted(set(deps))
    for dep_id in deps:
        dep = db.get(Subtask, dep_id)
        if not dep or dep.task_id != subtask.task_id:
            raise Conflict("Dependency {} does not exist in this task".format(dep_id))
    if subtask.id is not None and _would_cycle(db, subtask.id, deps):
        raise Conflict("Dependencies would create a cycle")
    subtask.dependencies = [SubtaskDependency(depends_on_id=d) for d in deps]


def create_subtask(db: Session, task: Task, data: schemas.SubtaskCreate) -> Subtask:
    subtask = prepare_subtask(db, task, data)
    db.commit()
    return subtask


def prepare_subtask(db: Session, task: Task, data: schemas.SubtaskCreate) -> Subtask:
    subtask = Subtask(task_id=task.id, **data.model_dump(exclude={"depends_on"}))
    db.add(subtask)
    db.flush()
    try:
        _set_dependencies(db, subtask, data.depends_on)
    except Conflict:
        db.rollback()
        raise
    return subtask


def update_subtask(db: Session, subtask: Subtask, data: schemas.SubtaskUpdate) -> Subtask:
    changes = data.model_dump(exclude_unset=True)
    deps = changes.pop("depends_on", None)
    for k, v in changes.items():
        if v is not None:
            setattr(subtask, k, v)
    if deps is not None:
        try:
            _set_dependencies(db, subtask, deps)
        except Conflict:
            db.rollback()
            raise
    db.commit()
    return subtask


def _unmet_dependencies(db: Session, subtask: Subtask) -> List[int]:
    return [
        d.depends_on_id
        for d in subtask.dependencies
        if db.get(Subtask, d.depends_on_id).status != SubtaskStatus.DONE
    ]


def change_status(db: Session, subtask: Subtask, data: schemas.StatusChange) -> Subtask:
    new = data.status
    if new == SubtaskStatus.DONE:
        raise Conflict("Agents cannot set DONE. A human must approve via POST /api/subtasks/{id}/approve")
    if new == SubtaskStatus.IN_PROGRESS:
        unmet = _unmet_dependencies(db, subtask)
        if unmet:
            raise Conflict("Cannot start: dependencies not DONE: {}".format(unmet))
        if subtask.task.status == TaskStatus.TODO:
            subtask.task.status = TaskStatus.IN_PROGRESS
    if new == SubtaskStatus.BLOCKED and not data.reason:
        raise Conflict("A 'reason' is required when status is BLOCKED")
    subtask.status = new
    subtask.blocked_reason = data.reason if new == SubtaskStatus.BLOCKED else None
    db.commit()
    return subtask


def approve_subtask(db: Session, subtask: Subtask) -> Subtask:
    if subtask.status != SubtaskStatus.IN_REVIEW:
        raise Conflict("Only subtasks IN_REVIEW can be approved (current: {})".format(subtask.status.value))
    subtask.status = SubtaskStatus.DONE
    subtask.blocked_reason = None
    subtask.approved_by = "human"
    db.commit()
    return subtask


def request_changes(db: Session, subtask: Subtask, data: schemas.ReviewFeedback) -> Subtask:
    if subtask.status != SubtaskStatus.IN_REVIEW:
        raise Conflict("Only subtasks in review can be returned for changes.")
    db.add(SubtaskNote(subtask_id=subtask.id, author="human", content="Changes requested: " + data.content.strip()))
    # The Executor picks ready work from TODO and reads the subtask's notes with `aw next`.
    return change_status(db, subtask, schemas.StatusChange(status=SubtaskStatus.TODO))


def add_note(db: Session, subtask: Subtask, data: schemas.NoteCreate) -> SubtaskNote:
    note = SubtaskNote(subtask_id=subtask.id, **data.model_dump())
    db.add(note)
    db.commit()
    return note


def list_task_notes(db: Session, task_id: int) -> List[TaskNote]:
    return list(db.scalars(select(TaskNote).where(TaskNote.task_id == task_id).order_by(TaskNote.id)))


def _check_kind(kind: str) -> None:
    if kind not in schemas.TASK_NOTE_KINDS:
        raise Conflict("Invalid kind '{}': use one of {}.".format(kind, ", ".join(schemas.TASK_NOTE_KINDS)))


def get_task_note(db: Session, task_id: int, note_id: int) -> TaskNote:
    note = db.get(TaskNote, note_id)
    if not note or note.task_id != task_id:
        raise NotFound("Note {} not found in task {}".format(note_id, task_id))
    return note


def add_task_note(db: Session, task: Task, data: schemas.TaskNoteIn) -> TaskNote:
    _check_kind(data.kind)
    note = TaskNote(task_id=task.id, **data.model_dump())
    db.add(note)
    db.commit()
    return note


def update_task_note(db: Session, note: TaskNote, data: schemas.TaskNoteUpdate) -> TaskNote:
    if data.kind is not None:
        _check_kind(data.kind)
        note.kind = data.kind
    if data.content is not None:
        note.content = data.content
    db.commit()
    return note


def delete_task_note(db: Session, note: TaskNote) -> None:
    db.delete(note)
    db.commit()


def build_board(db: Session, task: Task) -> schemas.Board:
    columns: Dict[SubtaskStatus, List[Subtask]] = {s: [] for s in SubtaskStatus}
    for t in task.subtasks:
        columns[t.status].append(t)
    ready = [t for t in columns[SubtaskStatus.TODO] if not _unmet_dependencies(db, t)]
    ready.sort(key=lambda t: (PRIORITY_ORDER[t.priority], t.id))
    return schemas.Board(
        task_id=task.id,
        columns={s: [schemas.SubtaskOut.model_validate(t) for t in ts] for s, ts in columns.items()},
        ready_subtask_ids=[t.id for t in ready],
    )
