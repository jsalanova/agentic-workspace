from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.kanban.service import Conflict, NotFound
from app.modules.knowledge import schemas, service

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])


def _call(fn, *args):
    try:
        return fn(*args)
    except NotFound as e:
        raise HTTPException(404, str(e))
    except Conflict as e:
        raise HTTPException(409, str(e))
    except service.Unavailable as e:
        raise HTTPException(503, "Knowledge base unavailable (Qdrant/embeddings): {}".format(e))


@router.get("/search", response_model=schemas.SearchOut, summary="Semantic search over guides and task documents")
def search(q: str = Query(..., min_length=1), task_id: Optional[int] = None, project_id: Optional[int] = None,
           limit: int = Query(5, ge=1, le=20), db: Session = Depends(get_db)):
    """Search global guides plus the guides and task documents of one project (pass `task_id` or `project_id`).
    Returns the most relevant chunks; read the full source afterwards (`aw doc show` for task documents)."""
    if task_id is not None:
        project_id = _call(service.project_of_task, db, task_id)
    return {"query": q, "hits": _call(service.search, q, project_id, limit)}


@router.get("/status", response_model=schemas.StatusOut, summary="Vector store status")
def status():
    return service.status()


@router.post("/reindex", response_model=schemas.ReindexOut, summary="Rebuild the index from the database")
def reindex(db: Session = Depends(get_db)):
    return _call(service.reindex, db)


@router.post("/projects/{project_id}/index-repo", response_model=schemas.RepoIndexOut,
             summary="Index repository docs, ADRs and module map into Qdrant for a project")
def index_project_repo(project_id: int, db: Session = Depends(get_db)):
    return _call(service.index_project_repos, db, project_id)


@router.get("/guides", response_model=List[schemas.GuideOut], summary="List guides (global + the project's)")
def list_guides(project_id: Optional[int] = None, db: Session = Depends(get_db)):
    return service.list_guides(db, project_id)


@router.post("/guides", response_model=schemas.GuideDetail, status_code=201, summary="Create a guide")
def create_guide(body: schemas.GuideIn, db: Session = Depends(get_db)):
    return _call(service.create_guide, db, body.title, body.content, body.project_id)


@router.get("/guides/{guide_id}", response_model=schemas.GuideDetail, summary="Read a guide")
def get_guide(guide_id: int, db: Session = Depends(get_db)):
    return _call(service.get_guide, db, guide_id)


@router.put("/guides/{guide_id}", response_model=schemas.GuideDetail, summary="Edit a guide")
def update_guide(guide_id: int, body: schemas.GuideUpdate, db: Session = Depends(get_db)):
    return _call(service.update_guide, db, guide_id, body.title, body.content)


@router.delete("/guides/{guide_id}", status_code=204, summary="Delete a guide")
def delete_guide(guide_id: int, db: Session = Depends(get_db)):
    _call(service.delete_guide, db, guide_id)
