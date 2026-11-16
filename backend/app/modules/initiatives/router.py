from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.initiatives import schemas, service
from app.modules.kanban.service import Conflict, NotFound

router = APIRouter(prefix="/api", tags=["initiatives"])


def _call(fn, *args):
    try:
        return fn(*args)
    except NotFound as e:
        raise HTTPException(404, str(e))
    except Conflict as e:
        raise HTTPException(409, str(e))


@router.get("/initiatives", response_model=List[schemas.InitiativeOut], summary="List initiatives with progress")
def list_initiatives(db: Session = Depends(get_db)):
    return service.list_initiatives(db)


@router.post("/initiatives", response_model=schemas.InitiativeOut, status_code=201, summary="Create an initiative")
def create_initiative(b: schemas.InitiativeCreate, db: Session = Depends(get_db)):
    i = _call(service.create_initiative, db, b)
    return service.initiative_detail(db, i)


@router.get("/initiatives/{iid}", response_model=schemas.InitiativeDetail, summary="Initiative with epics and projects")
def get_initiative(iid: int, db: Session = Depends(get_db)):
    return service.initiative_detail(db, _call(service.get_initiative, db, iid))


@router.patch("/initiatives/{iid}", response_model=schemas.InitiativeDetail, summary="Edit an initiative")
def update_initiative(iid: int, b: schemas.InitiativeUpdate, db: Session = Depends(get_db)):
    i = _call(service.update_initiative, db, _call(service.get_initiative, db, iid), b)
    return service.initiative_detail(db, i)


@router.delete("/initiatives/{iid}", status_code=204, summary="Delete an initiative and its epics (tasks are kept)")
def delete_initiative(iid: int, db: Session = Depends(get_db)):
    _call(service.delete_initiative, db, _call(service.get_initiative, db, iid))


@router.post("/initiatives/{iid}/epics", response_model=schemas.EpicOut, status_code=201, summary="Create an epic")
def create_epic(iid: int, b: schemas.EpicCreate, db: Session = Depends(get_db)):
    e = _call(service.create_epic, db, _call(service.get_initiative, db, iid), b)
    return service.epic_detail(db, e)


@router.get("/epics", response_model=List[schemas.EpicRef], summary="All epics with their initiative (for pickers)")
def list_epics(db: Session = Depends(get_db)):
    return service.list_epics(db)


@router.get("/epics/{eid}", response_model=schemas.EpicDetail, summary="Epic with its tasks")
def get_epic(eid: int, db: Session = Depends(get_db)):
    return service.epic_detail(db, _call(service.get_epic, db, eid))


@router.patch("/epics/{eid}", response_model=schemas.EpicDetail, summary="Edit an epic")
def update_epic(eid: int, b: schemas.EpicUpdate, db: Session = Depends(get_db)):
    e = _call(service.update_epic, db, _call(service.get_epic, db, eid), b)
    return service.epic_detail(db, e)


@router.delete("/epics/{eid}", status_code=204, summary="Delete an epic (its tasks are kept, unassigned)")
def delete_epic(eid: int, db: Session = Depends(get_db)):
    _call(service.delete_epic, db, _call(service.get_epic, db, eid))
