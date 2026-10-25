"""Workspace rules: one branch per (epic, repo), commits tied to epics, verification before review."""
import os
import re
import threading
from typing import Dict, List, Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.modules.kanban.models import Epic, Project, Task, TaskNote
from app.modules.kanban.service import Conflict, NotFound, epic_repos
from app.modules.repos.models import Repo
from app.modules.workspace import git, schemas
from app.modules.workspace.models import AccountQuota, CommandRun, EpicBranch, ModeSetting, ModelOption, TerminalSession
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
        raise Conflict("Repo '{}' is not available at {} (is it mounted in docker-compose.yml?)".format(
            repo.name, repo.path))


def _log(db: Session, epic: Epic, task: Optional[Task], repo: Optional[Repo], kind: str, command: str,
         exit_code: int, output: str = "", duration_ms: int = 0) -> CommandRun:
    row = CommandRun(project_id=epic.project_id, epic_id=epic.id, task_id=task.id if task else None,
                     repo_id=repo.id if repo else None, kind=kind, command=command, exit_code=exit_code,
                     output=output, duration_ms=duration_ms)
    db.add(row)
    db.commit()
    return row


def _branches(db: Session, epic: Epic) -> Dict[int, EpicBranch]:
    return {b.repo_id: b for b in db.scalars(select(EpicBranch).where(EpicBranch.epic_id == epic.id))}


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "epic"


# ---------- Status ----------
def status(db: Session, epic: Epic) -> List[schemas.RepoWorkspace]:
    branches = _branches(db, epic)
    out = []
    for r in epic_repos(db, epic):
        b = branches.get(r.id)
        item = schemas.RepoWorkspace(
            repo_id=r.id, repo_name=r.name, path=r.path, verify_command=r.verify_command, is_repo=False,
            current_branch=None, clean=None, epic_branch=b.branch if b else None,
            base_branch=b.base_branch if b else None)
        if os.path.isdir(r.path) and git.is_repo(r.path):
            try:
                item.is_repo = True
                item.current_branch = git.current_branch(r.path)
                item.clean = git.is_clean(r.path)
            except git.GitError:
                item.is_repo = False
        out.append(item)
    return out


# ---------- Branches ----------
def _all_epic_branches(db: Session) -> set:
    return set(db.scalars(select(EpicBranch.branch)))


def _default_base(repo_path: str, name: str) -> str:
    """Base for diffs when the custom branch is already checked out: first of main/master/develop."""
    for cand in ("main", "master", "develop"):
        if cand != name and git.branch_exists(repo_path, cand):
            return cand
    raise Conflict("Cannot tell the base branch of '{}'; check out the base branch and retry".format(name))


def start_branches(db: Session, epic: Epic) -> List[schemas.BranchOut]:
    """Create (or check out) the epic branch in every repo of the epic. Idempotent."""
    existing = _branches(db, epic)
    result = []
    by_root = {}  # folders of one monorepo share a working tree and therefore one epic branch
    for repo in epic_repos(db, epic):
        _ensure_dir(repo)
        with repo_lock(repo):
            rec = existing.get(repo.id)
            root = git.find_root(repo.path)
            name = epic.branch_name or "epic-{}-{}".format(epic.id, _slug(epic.title))
            if root in by_root and git.current_branch(repo.path) == by_root[root][0]:
                branch, base = by_root[root]
                if rec:
                    rec.branch, rec.base_branch = branch, base
                else:
                    rec = EpicBranch(epic_id=epic.id, repo_id=repo.id, branch=branch, base_branch=base)
                    db.add(rec)
                db.commit()
            elif rec and git.branch_exists(repo.path, rec.branch):
                _git_call(git.checkout, repo.path, rec.branch)
                _log(db, epic, None, repo, "git", "git checkout {}".format(rec.branch), 0)
            else:
                base = _git_call(git.current_branch, repo.path)
                if base.startswith("epic-") or base in _all_epic_branches(db):
                    raise Conflict("Repo '{}' is on epic branch '{}'. Check out its base branch first.".format(
                        repo.name, base))
                exists = git.branch_exists(repo.path, name)
                if exists and not epic.branch_name:
                    raise Conflict("Branch '{}' already exists in '{}'".format(name, repo.name))
                if exists:  # user-defined branch that already exists: reuse it
                    if base == name:
                        base = _default_base(repo.path, name)
                    else:
                        _git_call(git.checkout, repo.path, name)
                else:
                    _git_call(git.checkout, repo.path, name, True)
                if rec:
                    rec.branch, rec.base_branch = name, base
                else:
                    rec = EpicBranch(epic_id=epic.id, repo_id=repo.id, branch=name, base_branch=base)
                    db.add(rec)
                db.commit()
                _log(db, epic, None, repo, "git",
                     "git checkout {} (from {})".format(name, base) if exists
                     else "git checkout -b {} (from {})".format(name, base), 0)
            by_root[root] = (rec.branch, rec.base_branch)
        result.append(schemas.BranchOut(repo_id=repo.id, repo_name=repo.name, branch=rec.branch,
                                        base_branch=rec.base_branch))
    return result


def _repo_of_epic(db: Session, epic: Epic, repo_id: int) -> Repo:
    for r in epic_repos(db, epic):
        if r.id == repo_id:
            return r
    raise Conflict("Repo {} does not belong to this epic".format(repo_id))


# ---------- Commit / diff ----------
def commit(db: Session, epic: Epic, repo_id: int, data: schemas.CommitIn) -> schemas.CommitOut:
    repo = _repo_of_epic(db, epic, repo_id)
    rec = _branches(db, epic).get(repo.id)
    if not rec:
        raise Conflict("No branch for this epic in '{}': POST /api/epics/{{id}}/branch first".format(repo.name))
    task = None
    if data.task_id is not None:
        task = db.get(Task, data.task_id)
        if not task or task.epic_id != epic.id:
            raise Conflict("Task {} does not belong to this epic".format(data.task_id))
    _ensure_dir(repo)
    full = "[epic #{}] {}".format(epic.id, data.message)
    if task:
        full = "[epic #{}][task #{}] {}".format(epic.id, task.id, data.message)
    with repo_lock(repo):
        if _git_call(git.current_branch, repo.path) != rec.branch:
            raise Conflict("Repo '{}' is not on '{}'. POST /api/epics/{{id}}/branch to check it out.".format(
                repo.name, rec.branch))
        sha = _git_call(git.commit_all, repo.path, full)
    _log(db, epic, task, repo, "git", "git commit: {}".format(full), 0, sha)
    if task:
        db.add(TaskNote(task_id=task.id, author="system", content="Commit {} in {}: {}".format(sha, repo.name, data.message)))
        db.commit()
    return schemas.CommitOut(sha=sha, message=full)


def diff(db: Session, epic: Epic) -> List[schemas.RepoDiff]:
    branches = _branches(db, epic)
    out = []
    for repo in epic_repos(db, epic):
        rec = branches.get(repo.id)
        if not rec:
            continue
        _ensure_dir(repo)
        with repo_lock(repo):
            commits, patch, truncated = _git_call(git.committed_diff, repo.path, rec.base_branch, rec.branch)
            dirty = (_git_call(git.current_branch, repo.path) == rec.branch) and not _git_call(git.is_clean, repo.path)
        out.append(schemas.RepoDiff(
            repo_id=repo.id, repo_name=repo.name, base_branch=rec.base_branch, branch=rec.branch, diff=patch,
            truncated=truncated, uncommitted_changes=dirty,
            commits=[schemas.CommitInfo(sha=s, subject=m) for s, m in commits]))
    return out


# ---------- Verification ----------
def verify(db: Session, epic: Epic, task: Optional[Task] = None) -> List[CommandRun]:
    """Run each repo's verify_command in that repo. Repos without a command are skipped."""
    repos = [r for r in epic_repos(db, epic) if r.verify_command]
    if not repos:
        raise Conflict("None of the epic's repos has a verify_command")
    rows = []
    for repo in repos:
        _ensure_dir(repo)
        with repo_lock(repo):
            res = run(repo.verify_command, cwd=repo.path, timeout=settings.command_timeout, shell=True)
        rows.append(_log(db, epic, task, repo, "verify", repo.verify_command, res.exit_code, res.output, res.duration_ms))
    return rows


def verify_for_review(db: Session, task: Task) -> None:
    """Called when a task moves to IN_REVIEW: no verify_command in any repo means no gate."""
    epic = task.epic
    if not any(r.verify_command for r in epic_repos(db, epic)):
        return
    rows = verify(db, epic, task)
    failed = [r for r in rows if r.exit_code != 0]
    if failed:
        detail = "\n".join("[{}] exit {}:\n{}".format(
            db.get(Repo, r.repo_id).name, r.exit_code, r.output[-1500:]) for r in failed)
        raise Conflict("Verification failed; fix it before review:\n" + detail)
    db.add(TaskNote(task_id=task.id, author="system", content="Verification passed: {}".format(
        ", ".join("`{}` ({} ms)".format(r.command, r.duration_ms) for r in rows))))
    db.commit()


def history(db: Session, project_id: int, epic_id: Optional[int], task_id: Optional[int], limit: int) -> List[CommandRun]:
    q = select(CommandRun).where(CommandRun.project_id == project_id)
    if epic_id:
        q = q.where(CommandRun.epic_id == epic_id)
    if task_id:
        q = q.where(CommandRun.task_id == task_id)
    return list(db.scalars(q.order_by(CommandRun.id.desc()).limit(limit)))


# ---------- Terminal sessions ----------
def register_terminal_session(db: Session, epic: Epic, data: schemas.TerminalSessionIn) -> TerminalSession:
    rec = db.scalar(select(TerminalSession).where(TerminalSession.cli_session == data.cli_session))
    if rec and rec.epic_id != epic.id:
        raise Conflict("That CLI session belongs to another epic")
    if rec is None:
        rec = TerminalSession(epic_id=epic.id, cli_session=data.cli_session)
        db.add(rec)
    rec.key, rec.cli, rec.mode, rec.focus = data.key, data.cli, data.mode, data.focus
    rec.title = data.title or rec.title or epic.title
    rec.model, rec.effort, rec.max_credits = data.model, data.effort, data.max_credits
    rec.account = data.account or rec.account
    rec.last_opened_at = func.now()
    db.commit()
    db.refresh(rec)
    return rec


def list_terminal_sessions(db: Session, epic: Epic) -> List[TerminalSession]:
    return list(db.scalars(select(TerminalSession).where(TerminalSession.epic_id == epic.id)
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


def overview(db: Session, recent: int = 8) -> dict:
    """What the home page shows: task progress per project and the most recent agent sessions."""
    projects: Dict[int, dict] = {}
    rows = db.execute(select(Epic.project_id, Epic.status, func.count()).where(Epic.archived.isnot(True))
                      .group_by(Epic.project_id, Epic.status)).all()
    for pid, status, n in rows:
        projects.setdefault(pid, {"project_id": pid, "epics": {}, "tasks": {}})["epics"][status.value] = n
    rows = db.execute(select(Epic.project_id, Task.status, func.count()).join(Epic, Task.epic_id == Epic.id)
                      .where(Epic.archived.isnot(True)).group_by(Epic.project_id, Task.status)).all()
    for pid, status, n in rows:
        projects.setdefault(pid, {"project_id": pid, "epics": {}, "tasks": {}})["tasks"][status.value] = n
    names = {p.id: p.name for p in db.scalars(select(Project))}
    sessions, seen = [], set()
    for rec in db.scalars(select(TerminalSession).order_by(TerminalSession.last_opened_at.desc(), TerminalSession.id.desc())):
        epic = db.get(Epic, rec.epic_id)
        if rec.key in seen or epic is None:  # a key reused by Restart counts once (its newest record)
            continue
        seen.add(rec.key)
        sessions.append({"id": rec.id, "key": rec.key, "epic_id": epic.id, "epic_title": epic.title, "project_id": epic.project_id,
                         "project_name": names.get(epic.project_id, ""), "mode": rec.mode, "focus": rec.focus, "title": rec.title,
                         "model": rec.model, "usage_aic": rec.usage_aic or 0, "last_opened_at": rec.last_opened_at.isoformat()})
        if len(sessions) >= recent:
            break
    return {"projects": list(projects.values()), "sessions": sessions}


def usage_summary(db: Session) -> dict:
    """Agent usage per GitHub account: total, and broken down by mode, epic and model."""
    accounts: Dict[str, dict] = {}
    epics = {e.id: e for e in db.scalars(select(Epic))}
    projects = {p.id: p.name for p in db.scalars(select(Project))}
    for rec in db.scalars(select(TerminalSession)):
        a = accounts.setdefault(rec.account or "unknown", {"account": rec.account or "unknown", "aic": 0.0, "requests": 0,
                                                           "tokens": 0, "sessions": 0, "by_mode": {}, "by_epic": {}, "by_model": {}})
        a["aic"] += rec.usage_aic or 0
        a["requests"] += rec.usage_requests or 0
        a["tokens"] += rec.usage_tokens or 0
        a["sessions"] += 1
        a["by_mode"][rec.mode] = a["by_mode"].get(rec.mode, 0) + (rec.usage_aic or 0)
        epic = a["by_epic"].setdefault(rec.epic_id, {"epic_id": rec.epic_id, "title": epics[rec.epic_id].title if rec.epic_id in epics else "", "aic": 0.0,
                                                               "project": projects.get(epics[rec.epic_id].project_id, "") if rec.epic_id in epics else ""})
        epic["aic"] += rec.usage_aic or 0
        for model, m in (rec.usage_models or {}).items():
            t = a["by_model"].setdefault(model, {"requests": 0, "tokens": 0})
            t["requests"] += m.get("requests", 0)
            t["tokens"] += m.get("tokens", 0)
    for q in db.scalars(select(AccountQuota)):
        accounts.setdefault(q.account, {"account": q.account, "aic": 0.0, "requests": 0, "tokens": 0, "sessions": 0,
                                        "by_mode": {}, "by_epic": {}, "by_model": {}})
    quotas = {q.account: q for q in db.scalars(select(AccountQuota))}
    out = []
    for a in accounts.values():
        q = quotas.get(a["account"])
        a["quota"] = {"used": q.used, "limit": q.limit, "synced_at": q.synced_at.isoformat()} if q else None
        a["aic"] = round(a["aic"], 2)
        a["by_mode"] = {k: round(v, 2) for k, v in a["by_mode"].items()}
        a["by_epic"] = sorted(({**e, "aic": round(e["aic"], 2)} for e in a["by_epic"].values()), key=lambda e: -e["aic"])
        by_project: Dict[str, float] = {}
        for e in a["by_epic"]:
            by_project[e["project"]] = by_project.get(e["project"], 0) + e["aic"]
        a["by_project"] = sorted(({"project": k, "aic": round(v, 2)} for k, v in by_project.items()), key=lambda p: -p["aic"])
        out.append(a)
    return {"accounts": sorted(out, key=lambda a: -a["aic"])}


# ---------- Mode settings ----------
def list_mode_settings(db: Session) -> List[schemas.ModeSettingOut]:
    saved = {m.mode: m for m in db.scalars(select(ModeSetting))}
    return [schemas.ModeSettingOut(mode=m, model=saved[m].model, effort=saved[m].effort, max_credits=saved[m].max_credits)
            if m in saved else schemas.ModeSettingOut(mode=m) for m in schemas.AGENT_MODES]


def put_mode_setting(db: Session, mode: str, data: schemas.ModeSettingIn) -> schemas.ModeSettingOut:
    if mode not in schemas.AGENT_MODES:
        raise NotFound("Unknown mode '{}'".format(mode))
    rec = db.get(ModeSetting, mode) or ModeSetting(mode=mode)
    rec.model, rec.effort, rec.max_credits = data.model or None, data.effort or None, data.max_credits or None
    db.add(rec)
    db.commit()
    return schemas.ModeSettingOut(mode=mode, model=rec.model, effort=rec.effort, max_credits=rec.max_credits)


# ---------- Model catalog ----------
SYNCABLE_CLIS = ("copilot", "claude")
BUILTIN_MODELS = {  # shown until the first sync; the Claude CLI accepts these aliases
    "copilot": [("auto", "Auto")],
    "claude": [("opus", "Opus (alias)"), ("sonnet", "Sonnet (alias)"), ("haiku", "Haiku (alias)")],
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
