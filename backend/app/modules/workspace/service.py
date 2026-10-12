"""Workspace rules: repo per project, one branch per task, verification before review."""
import re
import threading
from pathlib import Path
from typing import Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.modules.kanban.models import Project, Task, TaskNote
from app.modules.kanban.service import Conflict
from app.modules.workspace import git, schemas
from app.modules.workspace.models import CommandRun
from app.modules.workspace.runner import RunResult, run

_locks: Dict[int, threading.Lock] = {}
_locks_guard = threading.Lock()


def project_lock(project_id: int) -> threading.Lock:
    """Serialises git/verify operations per repo so concurrent calls don't corrupt the working tree."""
    with _locks_guard:
        return _locks.setdefault(project_id, threading.Lock())


def _projects_root() -> Path:
    return Path(settings.projects_dir).resolve()


def repo_dir(project: Project) -> str:
    if not project.repo_path:
        raise Conflict("Project has no workspace configured (PUT /api/projects/{id}/workspace)")
    root = _projects_root()
    path = (root / project.repo_path).resolve()
    if path == root or root not in path.parents:
        raise Conflict("repo_path must be a folder inside the projects directory")
    return str(path)


def _log(db: Session, project: Project, task: Optional[Task], kind: str, command: str, exit_code: int,
         output: str = "", duration_ms: int = 0) -> CommandRun:
    row = CommandRun(project_id=project.id, task_id=task.id if task else None, kind=kind,
                     command=command, exit_code=exit_code, output=output, duration_ms=duration_ms)
    db.add(row)
    db.commit()
    return row


def _git_call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except git.GitError as e:
        raise Conflict("git: {}".format(e))


# ---------- Configuration ----------
def configure(db: Session, project: Project, data: schemas.WorkspaceConfig) -> Project:
    project.repo_path = data.repo_path
    project.verify_command = data.verify_command or None
    path = repo_dir(project)
    with project_lock(project.id):
        _git_call(git.ensure_repo, path, data.clone_url)
    db.commit()
    _log(db, project, None, "git", "workspace configured: {}".format(data.repo_path), 0)
    return project


def status(project: Project) -> schemas.WorkspaceStatus:
    if not project.repo_path:
        return schemas.WorkspaceStatus(configured=False)
    path = repo_dir(project)
    base = schemas.WorkspaceStatus(configured=True, repo_path=project.repo_path,
                                   verify_command=project.verify_command)
    if not git.is_repo(path):
        return base
    base.is_repo = True
    base.current_branch = _git_call(git.current_branch, path)
    base.clean = _git_call(git.is_clean, path)
    return base


# ---------- Branch / commit / diff ----------
def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "task"


def start_branch(db: Session, project: Project, task: Task) -> schemas.BranchOut:
    """Create (or check out) the task branch from the current base branch."""
    path = repo_dir(project)
    with project_lock(project.id):
        if task.branch and git.branch_exists(path, task.branch):
            _git_call(git.checkout, path, task.branch)
            _log(db, project, task, "git", "git checkout {}".format(task.branch), 0)
            return schemas.BranchOut(branch=task.branch, base_branch=task.base_branch or "")
        base = _git_call(git.current_branch, path)
        if base.startswith("task-"):
            raise Conflict("Currently on task branch '{}'. Check out the base branch first.".format(base))
        name = task.branch or "task-{}-{}".format(task.id, _slug(task.title))
        if git.branch_exists(path, name):
            raise Conflict("Branch '{}' already exists".format(name))
        _git_call(git.checkout, path, name, True)
        task.branch, task.base_branch = name, base
        db.commit()
        _log(db, project, task, "git", "git checkout -b {} (from {})".format(name, base), 0)
    return schemas.BranchOut(branch=name, base_branch=base)


def _require_branch(task: Task) -> str:
    if not task.branch or not task.base_branch:
        raise Conflict("Task has no branch yet: POST /api/tasks/{id}/branch first")
    return task.branch


def commit(db: Session, project: Project, task: Task, message: str) -> schemas.CommitOut:
    branch = _require_branch(task)
    path = repo_dir(project)
    full = "[task #{}] {}".format(task.id, message)
    with project_lock(project.id):
        if _git_call(git.current_branch, path) != branch:
            raise Conflict("Not on task branch '{}'. POST /api/tasks/{{id}}/branch to check it out.".format(branch))
        sha = _git_call(git.commit_all, path, full)
        _log(db, project, task, "git", "git commit: {}".format(full), 0, sha)
    db.add(TaskNote(task_id=task.id, author="system", content="Commit {}: {}".format(sha, message)))
    db.commit()
    return schemas.CommitOut(sha=sha, message=full)


def diff(project: Project, task: Task) -> schemas.DiffOut:
    branch = _require_branch(task)
    path = repo_dir(project)
    with project_lock(project.id):
        commits, patch, truncated = _git_call(git.committed_diff, path, task.base_branch, branch)
        dirty = (_git_call(git.current_branch, path) == branch) and not _git_call(git.is_clean, path)
    return schemas.DiffOut(
        base_branch=task.base_branch, branch=branch, diff=patch, truncated=truncated, uncommitted_changes=dirty,
        commits=[schemas.CommitInfo(sha=s, subject=m) for s, m in commits],
    )


# ---------- Verification ----------
def verify(db: Session, project: Project, task: Optional[Task]) -> CommandRun:
    if not project.verify_command:
        raise Conflict("Project has no verify_command configured")
    path = repo_dir(project)
    with project_lock(project.id):
        result: RunResult = run(project.verify_command, cwd=path, timeout=settings.command_timeout, shell=True)
    return _log(db, project, task, "verify", project.verify_command, result.exit_code,
                result.output, result.duration_ms)


def verify_for_review(db: Session, task: Task) -> None:
    """Called when a task moves to IN_REVIEW: no verify_command means no gate."""
    project = db.get(Project, task.project_id)
    if not project.verify_command:
        return
    row = verify(db, project, task)
    if row.exit_code != 0:
        raise Conflict("Verification failed (exit {}); fix it before review:\n{}".format(
            row.exit_code, row.output[-2000:]))
    db.add(TaskNote(task_id=task.id, author="system",
                    content="Verification passed: `{}` ({} ms)".format(row.command, row.duration_ms)))
    db.commit()


def history(db: Session, project: Project, task_id: Optional[int], limit: int) -> List[CommandRun]:
    q = select(CommandRun).where(CommandRun.project_id == project.id)
    if task_id:
        q = q.where(CommandRun.task_id == task_id)
    return list(db.scalars(q.order_by(CommandRun.id.desc()).limit(limit)))
