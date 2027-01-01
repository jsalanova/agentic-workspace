"""Workspace rules: one branch per (task, repo), commits tied to tasks, verification before review."""
import json
import logging
import os
import re
import threading
from typing import Dict, List, Optional

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.modules.docs.models import TaskDoc
from app.modules.initiatives.models import Initiative, InitiativeSection
from app.modules.kanban.schemas import ReviewComment
from app.modules.kanban.models import Task, Project, ProjectStatus, Setting, Subtask, SubtaskNote, SubtaskStatus, TaskStatus
from app.modules.kanban.service import Conflict, NotFound, task_repos
from app.modules.knowledge.models import KnowledgeDoc
from app.modules.repos.models import Repo
from app.modules.skills.models import Skill
from app.modules.workspace import git, schemas
from app.modules.workspace.models import AccountQuota, CliQuota, CommandRun, TaskBranch, ModeSetting, ModelOption, TerminalSession
from app.modules.workspace.runner import run

_locks: Dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def repo_lock(repo: Repo) -> threading.Lock:
    """Serialises git/verify operations per git root (folders of one monorepo share a working tree)."""
    key = git.find_root(repo.path) or repo.path
    with _locks_guard:
        return _locks.setdefault(key, threading.Lock())


def _git_call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except git.GitError as e:
        raise Conflict("git: {}".format(e))


def _ensure_dir(repo: Repo) -> None:
    if not os.path.isdir(repo.path) or not git.is_repo(repo.path):
        raise Conflict("Repo '{}' is not available at {} (is it inside WORKSPACE_REPOS_HOST (.env)?)".format(
            repo.name, repo.path))


def _log(db: Session, task: Task, subtask: Optional[Subtask], repo: Optional[Repo], kind: str, command: str,
         exit_code: int, output: str = "", duration_ms: int = 0, worktree_digest: Optional[str] = None) -> CommandRun:
    row = CommandRun(project_id=task.project_id, task_id=task.id, subtask_id=subtask.id if subtask else None,
                     repo_id=repo.id if repo else None, kind=kind, command=command, exit_code=exit_code,
                     output=output, duration_ms=duration_ms, worktree_digest=worktree_digest)
    db.add(row)
    db.commit()
    return row


def _branches(db: Session, task: Task) -> Dict[int, TaskBranch]:
    return {b.repo_id: b for b in db.scalars(select(TaskBranch).where(TaskBranch.task_id == task.id))}


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "task"


def working_path(repo: Repo, branch: Optional[TaskBranch], require_exists: bool = True) -> str:
    """Effective directory for git/verify/checkpoint operations: isolated worktree when active, else main repo."""
    if branch and branch.worktree_path:
        if os.path.isdir(branch.worktree_path):
            return branch.worktree_path
        if require_exists:
            raise Conflict(
                "Worktree for '{}' is missing at {}. Recreate branches or clean up worktrees.".format(
                    repo.name, branch.worktree_path
                )
            )
    return repo.path


def _worktree_root(task: Task, git_root: str) -> str:
    root_slug = re.sub(r"[^a-z0-9._-]+", "-", os.path.basename(os.path.realpath(git_root)).lower()).strip("-") or "repo"
    return os.path.join(os.path.realpath(settings.repos_root), ".aw-worktrees", "task-{}".format(task.id), root_slug)


def _worktree_repo_path(repo: Repo, git_root: str, wt_root: str) -> str:
    rel = os.path.relpath(os.path.realpath(repo.path), os.path.realpath(git_root))
    return wt_root if rel == "." else os.path.join(wt_root, rel)


# ---------- Status ----------
def status(db: Session, task: Task) -> List[schemas.RepoWorkspace]:
    branches = _branches(db, task)
    out = []
    for r in task_repos(db, task):
        b = branches.get(r.id)
        wt = b.worktree_path if (b and b.worktree_path) else None
        effective = wt or r.path
        item = schemas.RepoWorkspace(
            repo_id=r.id, repo_name=r.name, path=r.path, worktree_path=wt,
            worktree_size_bytes=git.dir_size_bytes(wt) if (wt and os.path.isdir(wt)) else None,
            verify_command=r.verify_command,
            is_repo=False, current_branch=None, clean=None, task_branch=b.branch if b else None,
            base_branch=b.base_branch if b else None)
        if os.path.isdir(effective) and git.is_repo(effective):
            try:
                item.is_repo = True
                item.current_branch = git.current_branch(effective)
                item.clean = git.is_clean(effective)
            except git.GitError:
                item.is_repo = False
        out.append(item)
    return out


# ---------- Branches ----------
def _all_task_branches(db: Session) -> set:
    return set(db.scalars(select(TaskBranch.branch)))


def _default_base(repo_path: str, name: str) -> str:
    """Base for diffs when the custom branch is already checked out: first of main/master/develop."""
    for cand in ("main", "master", "develop"):
        if cand != name and git.branch_exists(repo_path, cand):
            return cand
    if not git.has_head(repo_path):
        return "main"
    raise Conflict("Cannot tell the base branch of '{}'; check out the base branch and retry".format(name))


def start_branches(db: Session, task: Task) -> List[schemas.BranchOut]:
    """Create (or check out) the task branch in every repo of the task.
    When `project.use_worktrees` is enabled, provisions an isolated git worktree per git root."""
    existing = _branches(db, task)
    use_wt = bool(task.project.use_worktrees)
    result = []
    by_root = {}  # folders of one monorepo share a working tree (or worktree) and therefore one task branch
    for repo in task_repos(db, task):
        _ensure_dir(repo)
        with repo_lock(repo):
            rec = existing.get(repo.id)
            root = git.find_root(repo.path)
            name = task.branch_name or "task-{}-{}".format(task.id, _slug(task.title))
            if use_wt:
                wt_root = _worktree_root(task, root)
                wt_path = _worktree_repo_path(repo, root, wt_root)
                if root in by_root:
                    branch, base = by_root[root]
                    if rec:
                        rec.branch, rec.base_branch, rec.worktree_path = branch, base, wt_path
                    else:
                        rec = TaskBranch(task_id=task.id, repo_id=repo.id, branch=branch, base_branch=base, worktree_path=wt_path)
                        db.add(rec)
                    db.commit()
                elif rec and rec.worktree_path and os.path.isdir(rec.worktree_path) and git.is_repo(rec.worktree_path):
                    if _git_call(git.current_branch, rec.worktree_path) != rec.branch:
                        _git_call(git.checkout, rec.worktree_path, rec.branch)
                else:
                    if not git.has_head(root):
                        raise Conflict(
                            "Repo '{}' has no commits yet. Make an initial commit before creating an isolated worktree.".format(
                                repo.name
                            )
                        )
                    cur = _git_call(git.current_branch, root)
                    if cur.startswith(("task-", "epic-")) or cur in _all_task_branches(db):
                        base = _default_base(root, name)
                    else:
                        base = cur
                    if rec and git.branch_exists(root, rec.branch):
                        target = rec.branch
                        if not os.path.isdir(wt_root):
                            _git_call(git.worktree_add, root, wt_root, target, False)
                        rec.worktree_path = wt_path
                        db.commit()
                        _log(db, task, None, repo, "git", "git worktree add {} {}".format(wt_root, target), 0)
                    else:
                        exists = git.branch_exists(root, name)
                        if exists and not task.branch_name:
                            raise Conflict("Branch '{}' already exists in '{}'".format(name, repo.name))
                        if exists:
                            if base == name:
                                base = _default_base(root, name)
                            _git_call(git.worktree_add, root, wt_root, name, False)
                        else:
                            _git_call(git.worktree_add, root, wt_root, name, True, base)
                        if rec:
                            rec.branch, rec.base_branch, rec.worktree_path = name, base, wt_path
                        else:
                            rec = TaskBranch(task_id=task.id, repo_id=repo.id, branch=name, base_branch=base, worktree_path=wt_path)
                            db.add(rec)
                        db.commit()
                        _log(db, task, None, repo, "git",
                             "git worktree add {} {} (from {})".format(wt_root, name, base), 0)
                by_root[root] = (rec.branch, rec.base_branch)
            else:
                cur_branch = _git_call(git.current_branch, repo.path)
                if root in by_root and cur_branch == by_root[root][0]:
                    branch, base = by_root[root]
                    if rec:
                        rec.branch, rec.base_branch = branch, base
                    else:
                        rec = TaskBranch(task_id=task.id, repo_id=repo.id, branch=branch, base_branch=base)
                        db.add(rec)
                    db.commit()
                elif rec and cur_branch == rec.branch:
                    # Already checked out on this task's branch (including unborn branches with 0 commits yet).
                    pass
                elif rec and git.branch_exists(repo.path, rec.branch):
                    _git_call(git.checkout, repo.path, rec.branch)
                    _log(db, task, None, repo, "git", "git checkout {}".format(rec.branch), 0)
                else:
                    base = cur_branch
                    if base == name:
                        # Already on this task's own branch (e.g. unborn or created beforehand); adopt it cleanly.
                        base = _default_base(repo.path, name)
                        exists = True
                    else:
                        if base.startswith(("task-", "epic-")) or base in _all_task_branches(db):
                            raise Conflict("Repo '{}' is on task branch '{}'. Check out its base branch first.".format(
                                repo.name, base))
                        exists = git.branch_exists(repo.path, name)
                        if exists and not task.branch_name:
                            raise Conflict("Branch '{}' already exists in '{}'".format(name, repo.name))
                        if exists:  # user-defined branch that already exists: reuse it
                            _git_call(git.checkout, repo.path, name)
                        else:
                            _git_call(git.checkout, repo.path, name, True)
                    if rec:
                        rec.branch, rec.base_branch = name, base
                    else:
                        rec = TaskBranch(task_id=task.id, repo_id=repo.id, branch=name, base_branch=base)
                        db.add(rec)
                    db.commit()
                    _log(db, task, None, repo, "git",
                         "git checkout {} (from {})".format(name, base) if exists
                         else "git checkout -b {} (from {})".format(name, base), 0)
                by_root[root] = (rec.branch, rec.base_branch)
        result.append(schemas.BranchOut(repo_id=repo.id, repo_name=repo.name, branch=rec.branch,
                                        base_branch=rec.base_branch, worktree_path=rec.worktree_path))
    return result


def cleanup_worktrees(db: Session, task: Task, force: bool = False) -> dict:
    """Safely remove isolated git worktrees for a task, preserving branches and commits.
    Refuses if any worktree has uncommitted changes unless `force=True`."""
    branches = _branches(db, task)
    targets = []  # (repo, rec, main_root, wt_root)
    seen_roots = set()
    for repo in task_repos(db, task):
        rec = branches.get(repo.id)
        if not rec or not rec.worktree_path:
            continue
        _ensure_dir(repo)
        main_root = git.find_root(repo.path)
        wt_root = _worktree_root(task, main_root)
        targets.append((repo, rec, main_root, wt_root))

    if not targets:
        return {"removed": 0, "paths": []}

    if not force:
        checked = set()
        for repo, rec, _main_root, wt_root in targets:
            if wt_root in checked or not os.path.isdir(wt_root):
                continue
            checked.add(wt_root)
            with repo_lock(repo):
                if git.is_repo(wt_root) and not _git_call(git.is_clean, wt_root):
                    raise Conflict(
                        "Worktree for '{}' has uncommitted changes. Commit, checkpoint, or remove with force.".format(
                            repo.name
                        )
                    )

    removed = []
    freed_bytes = 0
    for repo, rec, main_root, wt_root in targets:
        if wt_root not in seen_roots:
            seen_roots.add(wt_root)
            freed_bytes += git.dir_size_bytes(wt_root)
            with repo_lock(repo):
                _git_call(git.worktree_remove, main_root, wt_root, force)
            removed.append(wt_root)
            _log(db, task, None, repo, "git", "git worktree remove {}".format(wt_root), 0)
        rec.worktree_path = None
    db.commit()
    return {"removed": len(removed), "paths": removed, "freed_bytes": freed_bytes}


def list_project_worktrees(db: Session, project_id: int) -> schemas.ProjectWorktreesOut:
    """List all active isolated worktrees in a project with disk usage and clean/dirty status."""
    rows = db.execute(
        select(TaskBranch, Task, Repo)
        .join(Task, Task.id == TaskBranch.task_id)
        .join(Repo, Repo.id == TaskBranch.repo_id)
        .where(Task.project_id == project_id, TaskBranch.worktree_path.isnot(None))
        .order_by(Task.id.desc(), Repo.id)
    ).all()
    items: List[schemas.ProjectWorktreeItem] = []
    counted_roots = set()
    total_bytes = 0
    for rec, task, repo in rows:
        wt = rec.worktree_path
        if not wt:
            continue
        exists = os.path.isdir(wt)
        clean = None
        size = 0
        if exists and git.is_repo(wt):
            try:
                clean = git.is_clean(wt)
            except git.GitError:
                clean = None
            root_key = git.find_root(wt) or wt
            size = git.dir_size_bytes(wt)
            if root_key not in counted_roots:
                counted_roots.add(root_key)
                total_bytes += git.dir_size_bytes(root_key)
        items.append(schemas.ProjectWorktreeItem(
            task_id=task.id,
            task_title=task.title,
            task_status=task.status.value,
            archived=bool(task.archived),
            repo_id=repo.id,
            repo_name=repo.name,
            branch=rec.branch,
            worktree_path=wt,
            exists=exists,
            clean=clean,
            size_bytes=size,
        ))
    return schemas.ProjectWorktreesOut(items=items, total_bytes=total_bytes)


def prune_project_worktrees(db: Session, project_id: int, all_clean: bool = False) -> schemas.PruneWorktreesOut:
    """Remove clean worktrees across a project (by default DONE/archived tasks; or all clean tasks if `all_clean=True`)."""
    q = (
        select(Task)
        .join(TaskBranch, TaskBranch.task_id == Task.id)
        .where(Task.project_id == project_id, TaskBranch.worktree_path.isnot(None))
        .distinct()
    )
    tasks = list(db.scalars(q))
    removed = 0
    freed = 0
    skipped_dirty = 0
    for task in tasks:
        if not all_clean and task.status != TaskStatus.DONE and not task.archived:
            continue
        try:
            res = cleanup_worktrees(db, task, force=False)
            removed += res["removed"]
            freed += res.get("freed_bytes", 0)
        except Conflict:
            skipped_dirty += 1
    return schemas.PruneWorktreesOut(removed=removed, freed_bytes=freed, skipped_dirty=skipped_dirty)


def overlaps(db: Session, task: Task) -> List[schemas.TaskOverlap]:
    """Detect files modified by this task that are also modified by other active tasks in the same repos."""
    my_branches = _branches(db, task)
    if not my_branches:
        return []
    repos = {r.id: r for r in task_repos(db, task)}
    out: List[schemas.TaskOverlap] = []
    for repo_id, my_rec in my_branches.items():
        repo = repos.get(repo_id)
        if not repo:
            continue
        my_dir = working_path(repo, my_rec, require_exists=False)
        if not os.path.isdir(my_dir) or not git.is_repo(my_dir):
            continue
        try:
            with repo_lock(repo):
                my_files = set(git.changed_files(my_dir, my_rec.base_branch, my_rec.branch))
        except git.GitError:
            continue
        if not my_files:
            continue
        other_rows = db.execute(
            select(TaskBranch, Task)
            .join(Task, Task.id == TaskBranch.task_id)
            .where(
                TaskBranch.repo_id == repo_id,
                TaskBranch.task_id != task.id,
                Task.archived.isnot(True),
                Task.status != TaskStatus.DONE,
            )
        ).all()
        for other_rec, other_task in other_rows:
            other_dir = working_path(repo, other_rec, require_exists=False)
            if not os.path.isdir(other_dir) or not git.is_repo(other_dir):
                continue
            try:
                with repo_lock(repo):
                    other_files = set(git.changed_files(other_dir, other_rec.base_branch, other_rec.branch))
            except git.GitError:
                continue
            shared = sorted(my_files & other_files)
            if shared:
                out.append(schemas.TaskOverlap(
                    other_task_id=other_task.id,
                    other_task_title=other_task.title,
                    repo_id=repo.id,
                    repo_name=repo.name,
                    files=shared,
                ))
    return out


def _repo_of_task(db: Session, task: Task, repo_id: int) -> Repo:
    for r in task_repos(db, task):
        if r.id == repo_id:
            return r
    raise Conflict("Repo {} does not belong to this task".format(repo_id))


# ---------- Commit / diff ----------
def commit(db: Session, task: Task, repo_id: int, data: schemas.CommitIn) -> schemas.CommitOut:
    repo = _repo_of_task(db, task, repo_id)
    rec = _branches(db, task).get(repo.id)
    if not rec:
        raise Conflict("No branch for this task in '{}': POST /api/tasks/{{id}}/branch first".format(repo.name))
    subtask = None
    if data.subtask_id is not None:
        subtask = db.get(Subtask, data.subtask_id)
        if not subtask or subtask.task_id != task.id:
            raise Conflict("Subtask {} does not belong to this task".format(data.subtask_id))
    _ensure_dir(repo)
    wpath = working_path(repo, rec)
    full = "[task #{}] {}".format(task.id, data.message)
    if subtask:
        full = "[task #{}][subtask #{}] {}".format(task.id, subtask.id, data.message)
    with repo_lock(repo):
        if _git_call(git.current_branch, wpath) != rec.branch:
            raise Conflict("Repo '{}' is not on '{}'. POST /api/tasks/{{id}}/branch to check it out.".format(
                repo.name, rec.branch))
        sha = _git_call(git.commit_all, wpath, full)
    _log(db, task, subtask, repo, "git", "git commit: {}".format(full), 0, sha)
    if subtask:
        db.add(SubtaskNote(subtask_id=subtask.id, author="system", content="Commit {} in {}: {}".format(sha, repo.name, data.message)))
        db.commit()
    return schemas.CommitOut(sha=sha, message=full)


def diff(db: Session, task: Task) -> List[schemas.RepoDiff]:
    branches = _branches(db, task)
    out = []
    for repo in task_repos(db, task):
        rec = branches.get(repo.id)
        if not rec:
            continue
        _ensure_dir(repo)
        wpath = working_path(repo, rec)
        with repo_lock(repo):
            commits, patch, truncated = _git_call(git.committed_diff, wpath, rec.base_branch, rec.branch)
            dirty = (_git_call(git.current_branch, wpath) == rec.branch) and not _git_call(git.is_clean, wpath)
        out.append(schemas.RepoDiff(
            repo_id=repo.id, repo_name=repo.name, base_branch=rec.base_branch, branch=rec.branch, diff=patch,
            truncated=truncated, uncommitted_changes=dirty,
            commits=[schemas.CommitInfo(sha=s, subject=m) for s, m in commits]))
    return out


def _review_files(repo: Repo, branch: TaskBranch) -> dict:
    _ensure_dir(repo)
    wpath = working_path(repo, branch)
    with repo_lock(repo):
        patch, working, truncated = _git_call(git.review_patch, wpath, branch.base_branch, branch.branch)
    return {"branch": branch.branch, "base": branch.base_branch, "working": working,
            "truncated": truncated, "files": git.review_files(patch)}


def last_verification(db: Session, task_id: int, repo_id: int) -> Optional[CommandRun]:
    return db.scalar(select(CommandRun).where(CommandRun.task_id == task_id, CommandRun.repo_id == repo_id,
                                             CommandRun.kind == "verify").order_by(CommandRun.id.desc()).limit(1))


def review(db: Session, task: Task) -> list:
    branches = _branches(db, task)
    result = []
    for repo in task_repos(db, task):
        last = last_verification(db, task.id, repo.id)
        entry = {"repo_id": repo.id, "name": repo.name, "files": [],
                 "check": schemas.CommandRunOut.model_validate(last) if last else None}
        if repo.id in branches:
            try:
                entry.update(_review_files(repo, branches[repo.id]))
            except Conflict as e:
                entry["error"] = str(e)
        result.append(entry)
    return result


def review_comment(db: Session, subtask: Subtask, data: ReviewComment) -> SubtaskNote:
    anchor = data.anchor
    repo = _repo_of_task(db, subtask.task, anchor.repo_id)
    branch = _branches(db, subtask.task).get(repo.id)
    if not branch:
        raise Conflict("No task branch for this repository.")
    files = _review_files(repo, branch)["files"]
    file = next((f for f in files if f["path"] == anchor.path and f["revision"] == anchor.revision), None)
    if not file or not any(row[anchor.side] == anchor.line for row in file["rows"]):
        raise Conflict("The selected line no longer matches the diff. Refresh and review the changes again.")
    content = f"Review · {repo.name}/{anchor.path}:{anchor.line} ({anchor.side})\n{data.content.strip()}"
    note = SubtaskNote(subtask_id=subtask.id, author="human", content=content, review_anchor=anchor.model_dump())
    db.add(note)
    db.commit()
    return note


# ---------- Verification ----------
def verification_digest(repo: Repo, branch: Optional[TaskBranch]) -> Optional[str]:
    try:
        wpath = working_path(repo, branch, require_exists=False)
        if branch and git.current_branch(wpath) != branch.branch:
            return None
        return git.worktree_digest(wpath)
    except (git.GitError, OSError) as e:
        logging.getLogger(__name__).warning("Cannot fingerprint repository %s: %s", repo.id, e)
        return None


def verify(db: Session, task: Task, subtask: Optional[Subtask] = None) -> List[CommandRun]:
    """Run each repo's verify_command in that repo (or its isolated worktree). Repos without a command are skipped."""
    repos = [r for r in task_repos(db, task) if r.verify_command]
    if not repos:
        raise Conflict("None of the task's repos has a verify_command")
    branches = _branches(db, task)
    rows = []
    for repo in repos:
        _ensure_dir(repo)
        rec = branches.get(repo.id)
        wpath = working_path(repo, rec)
        with repo_lock(repo):
            before = verification_digest(repo, rec)
            res = run(repo.verify_command, cwd=wpath, timeout=settings.command_timeout, shell=True)
            current = before if res.ok and before and before == verification_digest(repo, rec) else None
            rows.append(_log(db, task, subtask, repo, "verify", repo.verify_command, res.exit_code, res.output,
                             res.duration_ms, worktree_digest=current))
    return rows


def verify_for_review(db: Session, subtask: Subtask) -> None:
    """Called when a subtask moves to IN_REVIEW: no verify_command in any repo means no gate."""
    task = subtask.task
    if not any(r.verify_command for r in task_repos(db, task)):
        return
    rows = verify(db, task, subtask)
    failed = [r for r in rows if r.exit_code != 0]
    if failed:
        detail = "\n".join("[{}] exit {}:\n{}".format(
            db.get(Repo, r.repo_id).name, r.exit_code, r.output[-1500:]) for r in failed)
        raise Conflict("Verification failed; fix it before review:\n" + detail)
    db.add(SubtaskNote(subtask_id=subtask.id, author="system", content="Verification passed: {}".format(
        ", ".join("`{}` ({} ms)".format(r.command, r.duration_ms) for r in rows))))
    db.commit()


def history(db: Session, project_id: int, task_id: Optional[int], subtask_id: Optional[int], limit: int) -> List[CommandRun]:
    q = select(CommandRun).where(CommandRun.project_id == project_id)
    if task_id:
        q = q.where(CommandRun.task_id == task_id)
    if subtask_id:
        q = q.where(CommandRun.subtask_id == subtask_id)
    return list(db.scalars(q.order_by(CommandRun.id.desc()).limit(limit)))


# ---------- Terminal sessions ----------
def register_terminal_session(db: Session, task: Task, data: schemas.TerminalSessionIn) -> TerminalSession:
    rec = db.scalar(select(TerminalSession).where(TerminalSession.cli_session == data.cli_session))
    if rec and rec.task_id != task.id:
        raise Conflict("That CLI session belongs to another task")
    if rec is None:
        rec = TerminalSession(task_id=task.id, cli_session=data.cli_session)
        db.add(rec)
    rec.key, rec.cli, rec.mode, rec.focus = data.key, data.cli, data.mode, data.focus
    rec.title = data.title or rec.title or task.title
    rec.model, rec.effort, rec.max_credits = data.model, data.effort, data.max_credits
    rec.account = data.account or rec.account
    rec.last_opened_at = func.now()
    db.commit()
    db.refresh(rec)
    return rec


def list_terminal_sessions(db: Session, task: Task) -> List[TerminalSession]:
    return list(db.scalars(select(TerminalSession).where(TerminalSession.task_id == task.id)
                           .order_by(TerminalSession.last_opened_at.desc(), TerminalSession.id.desc())))


def list_all_terminal_sessions(db: Session, cli: Optional[str] = None) -> List[TerminalSession]:
    q = select(TerminalSession).order_by(TerminalSession.id)
    return list(db.scalars(q.where(TerminalSession.cli == cli) if cli else q))


def terminal_session_by_key(db: Session, key: str) -> TerminalSession:
    rec = db.scalar(select(TerminalSession).where(TerminalSession.key == key).order_by(TerminalSession.last_opened_at.desc(), TerminalSession.id.desc()).limit(1))
    if rec is None:
        raise NotFound("No terminal session with key '{}'".format(key))
    return rec


def get_terminal_session(db: Session, session_id: int) -> TerminalSession:
    rec = db.get(TerminalSession, session_id)
    if rec is None:
        raise NotFound("Terminal session {} not found".format(session_id))
    return rec


def delete_terminal_session(db: Session, session_id: int) -> None:
    rec = db.get(TerminalSession, session_id)
    if rec is None:
        raise NotFound("Terminal session {} not found".format(session_id))
    db.delete(rec)
    db.commit()


def put_terminal_usage(db: Session, batch: schemas.TerminalUsageBatch) -> int:
    """Stores the usage the bridge read from the CLI's session logs; unknown sessions are ignored."""
    by_id = {u.cli_session: u for u in batch.sessions}
    n = 0
    for rec in db.scalars(select(TerminalSession).where(TerminalSession.cli_session.in_(list(by_id)))):
        u = by_id[rec.cli_session]
        rec.usage_aic, rec.usage_requests, rec.usage_tokens = round(u.aic, 3), u.requests, u.tokens
        rec.usage_models, rec.usage_at = u.models, func.now()
        n += 1
    db.commit()
    return n


def put_account_quota(db: Session, account: str, data: schemas.AccountQuotaIn) -> None:
    rec = db.get(AccountQuota, account) or AccountQuota(account=account)
    rec.used, rec.limit, rec.synced_at = data.used, data.limit, func.now()
    db.add(rec)
    db.commit()


def put_cli_quota(db: Session, cli: str, data: schemas.CliQuotaIn) -> None:
    if cli not in SYNCABLE_CLIS:
        raise NotFound("Unknown CLI '{}'".format(cli))
    rec = db.get(CliQuota, cli) or CliQuota(cli=cli)
    rec.payload, rec.synced_at = data.payload, func.now()
    db.add(rec)
    db.commit()


def search_workspace(db: Session, q: str) -> list:
    """Return navigation metadata only. Keep a few matches per type so documents don't crowd out tasks."""
    results = []

    def collect(kind, query, title, *fields):
        matches = [field.icontains(q, autoescape=True) for field in (title, *fields)]
        query = query.where(or_(*matches)).order_by(
            (func.lower(title) == func.lower(q)).desc(), matches[0].desc(), title, query.selected_columns.id
        ).limit(6)
        results.extend(dict(row, kind=kind) for row in db.execute(query).mappings())

    collect("Project", select(Project.id, Project.name.label("title")), Project.name)
    collect("Initiative", select(Initiative.id, Initiative.name.label("title"), Initiative.ticket.label("context")),
            Initiative.name, Initiative.ticket)
    scope = (Task.project_id, Project.name.label("context"))
    collect("Task", select(Task.id, Task.title, *scope).join(Project), Task.title)
    parent = (Task.id.label("task_id"), Task.project_id, (Project.name + " / " + Task.title).label("context"))
    collect("Subtask", select(Subtask.id, Subtask.title, *parent).select_from(Subtask).join(Task).join(Project),
            Subtask.title)
    collect("Document", select(TaskDoc.id, TaskDoc.name.label("title"), *parent).select_from(TaskDoc).join(Task).join(Project),
            TaskDoc.name, TaskDoc.content)
    collect("Skill", select(Skill.id, Skill.name.label("title")), Skill.name, Skill.description)
    collect("Guide", select(KnowledgeDoc.id, KnowledgeDoc.title, Project.name.label("context")).outerjoin(Project),
            KnowledgeDoc.title, KnowledgeDoc.content)
    return sorted(results, key=lambda r: q.casefold() not in r["title"].casefold())


def inbox(db: Session) -> list:
    active = (Project.status == ProjectStatus.ACTIVE, Task.archived.isnot(True), Task.status != TaskStatus.DONE)
    scope = (Project.id.label("project_id"), Project.name.label("project_name"),
             Task.id.label("task_id"), Task.title.label("task_title"))
    pending = (select(*scope, Subtask.id, Subtask.title, Subtask.status.label("kind"), Subtask.blocked_reason)
               .select_from(Subtask).join(Task).join(Project)
               .where(*active, Subtask.status.in_([SubtaskStatus.BLOCKED, SubtaskStatus.IN_REVIEW]))
               .order_by(Subtask.updated_at.desc(), Subtask.id.desc()))
    items = [dict(row) for row in db.execute(pending).mappings()]

    # A successful retry clears only the failure for that task and repository.
    latest = (select(func.max(CommandRun.id)).where(CommandRun.kind == "verify")
              .group_by(CommandRun.task_id, CommandRun.repo_id))
    failures = (select(*scope, CommandRun.id, Repo.name.label("repo_name"), CommandRun.exit_code)
                .select_from(CommandRun).join(Task, Task.id == CommandRun.task_id).join(Project, Project.id == Task.project_id)
                .join(Repo, Repo.id == CommandRun.repo_id)
                .where(*active, CommandRun.id.in_(latest), CommandRun.exit_code != 0))
    items.extend(dict(row, kind="VERIFY") for row in db.execute(failures).mappings())
    drafts = (select(InitiativeSection.id, InitiativeSection.title, InitiativeSection.initiative_id,
                     Initiative.name.label("initiative_name")).join(Initiative)
              .where(InitiativeSection.draft.isnot(None)).order_by(InitiativeSection.draft_at.desc()))
    items.extend(dict(row, kind="DRAFT") for row in db.execute(drafts).mappings())
    return items


def overview(db: Session, recent: int = 8, live: Optional[List[str]] = None) -> dict:
    """Project progress, recent sessions plus any older live sessions, and pending decisions."""
    projects: Dict[int, dict] = {}
    rows = db.execute(select(Task.project_id, Task.status, func.count()).where(Task.archived.isnot(True))
                      .group_by(Task.project_id, Task.status)).all()
    for pid, status, n in rows:
        projects.setdefault(pid, {"project_id": pid, "tasks": {}, "subtasks": {}})["tasks"][status.value] = n
    rows = db.execute(select(Task.project_id, Subtask.status, func.count()).join(Task, Subtask.task_id == Task.id)
                      .where(Task.archived.isnot(True)).group_by(Task.project_id, Subtask.status)).all()
    for pid, status, n in rows:
        projects.setdefault(pid, {"project_id": pid, "tasks": {}, "subtasks": {}})["subtasks"][status.value] = n
    s = TerminalSession
    order = (s.last_opened_at.desc(), s.id.desc())
    # Restart may reuse a key. Rank before applying the home page limit.
    ranked = select(s.id, s.last_opened_at, func.row_number().over(partition_by=s.key, order_by=order).label("pos")).cte()
    newest = (select(ranked.c.id).where(ranked.c.pos == 1)
              .order_by(ranked.c.last_opened_at.desc(), ranked.c.id.desc()).limit(recent).correlate(None))
    query = (select(s.id, s.key, s.task_id, Task.title.label("task_title"), Task.project_id,
                    Project.name.label("project_name"), s.mode, s.focus, s.title, s.model,
                    func.coalesce(s.usage_aic, 0).label("usage_aic"), s.last_opened_at)
             .select_from(s).join(Task).join(Project).join(ranked, ranked.c.id == s.id)
             .where(ranked.c.pos == 1, or_(s.id.in_(newest), s.key.in_(live or []))).order_by(*order))
    return {"projects": list(projects.values()), "sessions": [dict(row) for row in db.execute(query).mappings()],
            "inbox": inbox(db)}


def usage_summary(db: Session) -> dict:
    """Agent usage per GitHub account: total, and broken down by mode, task and model."""
    accounts: Dict[str, dict] = {}
    tasks = {e.id: e for e in db.scalars(select(Task))}
    projects = {p.id: p.name for p in db.scalars(select(Project))}
    for rec in db.scalars(select(TerminalSession)):
        a = accounts.setdefault(rec.account or "unknown", {"account": rec.account or "unknown", "aic": 0.0, "requests": 0,
                                                           "tokens": 0, "sessions": 0, "by_mode": {}, "by_task": {}, "by_model": {}})
        a["aic"] += rec.usage_aic or 0
        a["requests"] += rec.usage_requests or 0
        a["tokens"] += rec.usage_tokens or 0
        a["sessions"] += 1
        a["by_mode"][rec.mode] = a["by_mode"].get(rec.mode, 0) + (rec.usage_aic or 0)
        task = a["by_task"].setdefault(rec.task_id, {"task_id": rec.task_id, "title": tasks[rec.task_id].title if rec.task_id in tasks else "", "aic": 0.0,
                                                               "project": projects.get(tasks[rec.task_id].project_id, "") if rec.task_id in tasks else ""})
        task["aic"] += rec.usage_aic or 0
        for model, m in (rec.usage_models or {}).items():
            t = a["by_model"].setdefault(model, {"requests": 0, "tokens": 0})
            t["requests"] += m.get("requests", 0)
            t["tokens"] += m.get("tokens", 0)
    for q in db.scalars(select(AccountQuota)):
        accounts.setdefault(q.account, {"account": q.account, "aic": 0.0, "requests": 0, "tokens": 0, "sessions": 0,
                                        "by_mode": {}, "by_task": {}, "by_model": {}})
    quotas = {q.account: q for q in db.scalars(select(AccountQuota))}
    out = []
    for a in accounts.values():
        q = quotas.get(a["account"])
        a["quota"] = {"used": q.used, "limit": q.limit, "synced_at": q.synced_at.isoformat()} if q else None
        a["aic"] = round(a["aic"], 2)
        a["by_mode"] = {k: round(v, 2) for k, v in a["by_mode"].items()}
        a["by_task"] = sorted(({**e, "aic": round(e["aic"], 2)} for e in a["by_task"].values()), key=lambda e: -e["aic"])
        by_project: Dict[str, float] = {}
        for e in a["by_task"]:
            by_project[e["project"]] = by_project.get(e["project"], 0) + e["aic"]
        a["by_project"] = sorted(({"project": k, "aic": round(v, 2)} for k, v in by_project.items()), key=lambda p: -p["aic"])
        out.append(a)
    cli_quotas = {
        q.cli: {"payload": q.payload, "synced_at": q.synced_at.isoformat()}
        for q in db.scalars(select(CliQuota))
    }
    return {"accounts": sorted(out, key=lambda a: -a["aic"]), "cli_quotas": cli_quotas}


# ---------- Mode settings ----------
def list_mode_settings(db: Session, cli: str = "copilot") -> List[schemas.ModeSettingOut]:
    if cli not in SYNCABLE_CLIS:
        raise NotFound("Unknown CLI '{}'".format(cli))
    saved = {m.mode: m for m in db.scalars(select(ModeSetting).where(ModeSetting.cli == cli))}
    return [schemas.ModeSettingOut(cli=cli, mode=m, model=saved[m].model, effort=saved[m].effort, max_credits=saved[m].max_credits)
            if m in saved else schemas.ModeSettingOut(cli=cli, mode=m) for m in schemas.AGENT_MODES]


def put_mode_setting(db: Session, mode: str, data: schemas.ModeSettingIn, cli: str = "copilot") -> schemas.ModeSettingOut:
    if cli not in SYNCABLE_CLIS:
        raise NotFound("Unknown CLI '{}'".format(cli))
    if mode not in schemas.AGENT_MODES:
        raise NotFound("Unknown mode '{}'".format(mode))
    rec = db.get(ModeSetting, (cli, mode)) or ModeSetting(cli=cli, mode=mode)
    rec.model, rec.effort, rec.max_credits = data.model or None, data.effort or None, data.max_credits or None
    db.add(rec)
    db.commit()
    return schemas.ModeSettingOut(cli=cli, mode=mode, model=rec.model, effort=rec.effort, max_credits=rec.max_credits)


# ---------- Model catalog ----------
SYNCABLE_CLIS = ("copilot", "claude", "agy")
BUILTIN_MODELS = {  # shown until the first sync; the Claude CLI accepts these aliases
    "copilot": [("auto", "Auto")],
    "claude": [("opus", "Opus (alias)"), ("sonnet", "Sonnet (alias)"), ("haiku", "Haiku (alias)")],
    "agy": [
        ("gemini-4-neon-high", "Gemini Neon (High)"),
        ("gemini-helium-high", "Gemini Helium (High)"),
        ("gemini-pro-orchestrator-neon", "Orchestrator (Neon)"),
    ],
}


def model_catalog(db: Session) -> Dict[str, List[schemas.ModelOptionOut]]:
    out: Dict[str, List[schemas.ModelOptionOut]] = {}
    for cli in SYNCABLE_CLIS:
        rows = list(db.scalars(select(ModelOption).where(ModelOption.cli == cli).order_by(ModelOption.position)))
        out[cli] = ([schemas.ModelOptionOut(model_id=m.model_id, label=m.label, category=m.category, synced_at=m.synced_at)
                     for m in rows] if rows else
                    [schemas.ModelOptionOut(model_id=i, label=l) for i, l in BUILTIN_MODELS[cli]])
    return out


def replace_model_catalog(db: Session, cli: str, models: List[schemas.ModelOptionIn]) -> List[schemas.ModelOptionOut]:
    if cli not in SYNCABLE_CLIS:
        raise NotFound("Unknown CLI '{}'".format(cli))
    for old in db.scalars(select(ModelOption).where(ModelOption.cli == cli)):
        db.delete(old)
    db.flush()
    seen = set()
    for pos, m in enumerate(models):
        if m.model_id in seen:
            continue
        seen.add(m.model_id)
        db.add(ModelOption(cli=cli, model_id=m.model_id, label=m.label, category=m.category, position=pos))
    db.commit()
    return model_catalog(db)[cli]


# ---------- Multi-CLI Role Routing & Budget Guards ----------
ROUTING_KEY = "role_routing"


def get_routing(db: Session) -> schemas.RoutingConfig:
    row = db.get(Setting, ROUTING_KEY)
    raw = {}
    if row and row.value:
        try:
            raw = json.loads(row.value)
        except ValueError:
            raw = {}
    raw_modes = raw.get("modes") if isinstance(raw.get("modes"), dict) else {}
    modes = {
        m: (raw_modes.get(m) if raw_modes.get(m) in SYNCABLE_CLIS else None)
        for m in schemas.AGENT_MODES
    }
    raw_accounts = raw.get("accounts") if isinstance(raw.get("accounts"), dict) else {}
    accounts = {
        m: (str(raw_accounts.get(m)).strip() if raw_accounts.get(m) else None)
        for m in schemas.AGENT_MODES
    }
    warn = raw.get("budget_warn_pct", 80)
    try:
        warn = max(50, min(99, int(warn)))
    except (TypeError, ValueError):
        warn = 80
    return schemas.RoutingConfig(modes=modes, accounts=accounts, budget_warn_pct=warn)


def put_routing(db: Session, data: schemas.RoutingConfig) -> schemas.RoutingConfig:
    modes: Dict[str, Optional[str]] = {}
    accounts: Dict[str, Optional[str]] = {}
    for m in schemas.AGENT_MODES:
        val = data.modes.get(m)
        if val in (None, ""):
            modes[m] = None
        elif val in SYNCABLE_CLIS:
            modes[m] = val
        else:
            raise Conflict("Unknown CLI '{}' for mode '{}'".format(val, m))
        acc = (data.accounts or {}).get(m)
        accounts[m] = str(acc).strip()[:100] if acc and str(acc).strip() else None
    for k in data.modes:
        if k not in schemas.AGENT_MODES:
            raise Conflict("Unknown mode '{}'".format(k))
    for k in (data.accounts or {}):
        if k not in schemas.AGENT_MODES:
            raise Conflict("Unknown mode '{}'".format(k))
    clean = schemas.RoutingConfig(modes=modes, accounts=accounts, budget_warn_pct=data.budget_warn_pct)
    row = db.get(Setting, ROUTING_KEY) or Setting(key=ROUTING_KEY)
    row.value = json.dumps(clean.model_dump())
    db.add(row)
    db.commit()
    return clean
