from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.events import bus
from app.modules.docs import schemas, service
from app.modules.kanban import service as kanban
from app.modules.kanban.service import Conflict, NotFound

router = APIRouter(prefix="/api")


def _call(fn, *args):
    try:
        return fn(*args)
    except NotFound as e:
        raise HTTPException(404, str(e))
    except Conflict as e:
        raise HTTPException(409, str(e))


@router.get("/epics/{epic_id}/docs", response_model=List[schemas.DocOut], tags=["docs"], summary="List epic documents")
def list_docs(epic_id: int, db: Session = Depends(get_db)):
    _call(kanban.get_epic, db, epic_id)
    return service.list_docs(db, epic_id)


@router.get("/epics/{epic_id}/docs/{name}", response_model=schemas.DocDetail, tags=["docs"], summary="Read a document")
def get_doc(epic_id: int, name: str, db: Session = Depends(get_db)):
    return _call(service.get_doc, db, epic_id, name)


@router.put("/epics/{epic_id}/docs/{name}", response_model=schemas.DocDetail, tags=["docs"],
            summary="Create or replace a document")
def write_doc(epic_id: int, name: str, body: schemas.DocWrite, db: Session = Depends(get_db)):
    epic = _call(kanban.get_epic, db, epic_id)
    doc = _call(service.write_doc, db, epic_id, name, body.content, body.author)
    bus.publish("doc.changed", epic.project_id, {"epic_id": epic_id, "name": name})
    return doc


@router.delete("/epics/{epic_id}/docs/{name}", status_code=204, tags=["docs"], summary="Delete a document")
def delete_doc(epic_id: int, name: str, db: Session = Depends(get_db)):
    epic = _call(kanban.get_epic, db, epic_id)
    _call(service.delete_doc, db, epic_id, name)
    bus.publish("doc.changed", epic.project_id, {"epic_id": epic_id, "name": name})
