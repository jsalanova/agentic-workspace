"""Global repo registry. Paths must live inside the configured repos root (the mounted volume)."""
import os
from pathlib import Path
from typing import List

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.modules.kanban.models import TaskRepo, Project
from app.modules.kanban.service import Conflict, NotFound
from app.modules.repos import schemas
from app.modules.repos.models import Repo
from app.modules.workspace import git


def root() -> Path:
    return Path(settings.repos_root).resolve()


def resolve_path(raw: str) -> str:
    r = root()
    p = Path(raw)
    p = (p if p.is_absolute() else r / p).resolve()
    if p == r or r not in p.parents:
        raise Conflict("Path must be a folder inside the repos root ({}). It must be inside WORKSPACE_REPOS_HOST (.env).".format(r))
    return str(p)


def get_repo(db: Session, repo_id: int) -> Repo:
    repo = db.get(Repo, repo_id)
    if not repo:
        raise NotFound("Repo {} not found".format(repo_id))
    return repo


def create_repo(db: Session, data: schemas.RepoCreate) -> Repo:
    path = resolve_path(data.path)
    try:
        git.ensure_repo(path, data.clone_url)
    except git.GitError as e:
        raise Conflict("git: {}".format(e))
    repo = Repo(name=data.name, path=path, verify_command=data.verify_command or None)
    db.add(repo)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise Conflict("A repo with that name or path is already registered")
    return repo


def update_repo(db: Session, repo: Repo, data: schemas.RepoUpdate) -> Repo:
    changes = data.model_dump(exclude_unset=True)
    if "name" in changes and changes["name"]:
        repo.name = changes["name"]
    if "verify_command" in changes:
        repo.verify_command = changes["verify_command"] or None
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise Conflict("A repo with that name already exists")
    return repo


def delete_repo(db: Session, repo: Repo) -> None:
    in_use = db.scalar(select(Project.id).where(Project.repo_id == repo.id).limit(1)) or \
        db.scalar(select(TaskRepo.task_id).where(TaskRepo.repo_id == repo.id).limit(1))
    if in_use:
        raise Conflict("Repo is used by a project or task; detach it first")
    db.delete(repo)
    db.commit()


def status(repo: Repo) -> schemas.RepoStatus:
    if not os.path.isdir(repo.path) or not git.is_repo(repo.path):
        return schemas.RepoStatus(id=repo.id, is_repo=False)
    try:
        return schemas.RepoStatus(id=repo.id, is_repo=True, current_branch=git.current_branch(repo.path),
                                  clean=git.is_clean(repo.path))
    except git.GitError:
        return schemas.RepoStatus(id=repo.id, is_repo=False)


def discover(db: Session) -> List[schemas.DiscoveredRepo]:
    """Git repos found up to two levels under the root that are not registered yet."""
    known = {r.path for r in db.scalars(select(Repo))}
    found = []
    r = root()
    if not r.is_dir():
        return found
    for level1 in sorted(r.iterdir()):
        if not level1.is_dir() or level1.name.startswith("."):
            continue
        candidates = [level1] if git.is_root(str(level1)) else sorted(
            c for c in level1.iterdir() if c.is_dir() and not c.name.startswith("."))
        for c in candidates:
            if git.is_root(str(c)) and str(c) not in known:
                found.append(schemas.DiscoveredRepo(name=c.name, path=str(c.relative_to(r))))
    return found
