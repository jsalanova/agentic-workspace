from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.events import bus
from app.modules.kanban.service import Conflict, NotFound
from app.modules.repos import schemas, service
from app.modules.repos.models import Repo

router = APIRouter(prefix="/api/repos")


def _call(fn, *args):
    try:
        return fn(*args)
    except NotFound as e:
        raise HTTPException(404, str(e))
    except Conflict as e:
        raise HTTPException(409, str(e))


@router.get("", response_model=schemas.RepoList, tags=["repos"], summary="List registered repos")
def list_repos(db: Session = Depends(get_db)):
    """Global registry of repos. Projects and epics select from this list."""
    return {"root": str(service.root()), "repos": db.scalars(select(Repo).order_by(Repo.name)).all()}


@router.get("/discover", response_model=List[schemas.DiscoveredRepo], tags=["repos"],
            summary="Find unregistered git repos under the repos root")
def discover(db: Session = Depends(get_db)):
    """Scans the mounted repos root (two levels deep) for git repos that are not registered yet."""
    return service.discover(db)


@router.post("", response_model=schemas.RepoOut, status_code=201, tags=["repos"], summary="Register a repo")
def create_repo(body: schemas.RepoCreate, db: Session = Depends(get_db)):
    """Register a repo folder. It must be inside the repos root; it is `git init`-ed or cloned if not a repo yet."""
    repo = _call(service.create_repo, db, body)
    bus.publish("repo.changed", None, {"id": repo.id})
    return repo


@router.get("/{repo_id}/status", response_model=schemas.RepoStatus, tags=["repos"], summary="Repo git status")
def repo_status(repo_id: int, db: Session = Depends(get_db)):
    """Current branch and whether the working tree is clean."""
    return service.status(_call(service.get_repo, db, repo_id))


@router.patch("/{repo_id}", response_model=schemas.RepoOut, tags=["repos"], summary="Update a repo")
def update_repo(repo_id: int, body: schemas.RepoUpdate, db: Session = Depends(get_db)):
    """Rename or change the verify command of a repo."""
    repo = _call(service.update_repo, db, _call(service.get_repo, db, repo_id), body)
    bus.publish("repo.changed", None, {"id": repo.id})
    return repo


@router.delete("/{repo_id}", status_code=204, tags=["repos"], summary="Unregister a repo")
def delete_repo(repo_id: int, db: Session = Depends(get_db)):
    """Removes the registry entry only (never touches files). Fails while a project/epic uses it."""
    _call(service.delete_repo, db, _call(service.get_repo, db, repo_id))
    bus.publish("repo.changed", None, {"id": repo_id})
