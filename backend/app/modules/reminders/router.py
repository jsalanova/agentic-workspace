from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.kanban.service import NotFound
from app.modules.reminders import schemas, service

router = APIRouter(prefix="/api/reminders", tags=["reminders"])


def _call(fn, *args):
    try:
        return fn(*args)
    except NotFound as e:
        raise HTTPException(404, str(e))


@router.get("", response_model=List[schemas.ReminderOut], summary="List the reminders (open first, by due date)")
def list_reminders(db: Session = Depends(get_db)):
    return service.list_reminders(db)


@router.post("", response_model=schemas.ReminderOut, status_code=201, summary="Create a reminder")
def create_reminder(b: schemas.ReminderIn, db: Session = Depends(get_db)):
    return _call(service.create_reminder, db, b.title, b.notes, b.due_at, b.repeat, b.project_id)


@router.post("/claim-due", response_model=List[schemas.ReminderOut],
             summary="Due reminders not notified yet (marks them as notified; used by the host bridge)")
def claim_due(db: Session = Depends(get_db)):
    return service.claim_due(db)


@router.put("/{rid}", response_model=schemas.ReminderOut, summary="Edit a reminder")
def update_reminder(rid: int, b: schemas.ReminderIn, db: Session = Depends(get_db)):
    return _call(service.update_reminder, db, rid, b.title, b.notes, b.due_at, b.repeat, b.project_id)


@router.post("/{rid}/done", response_model=schemas.ReminderOut, summary="Mark done (recurring ones move to the next occurrence)")
def done(rid: int, value: bool = Query(True), db: Session = Depends(get_db)):
    return _call(service.set_done, db, rid, value)


@router.post("/{rid}/snooze", response_model=schemas.ReminderOut, summary="Postpone N minutes from now")
def snooze(rid: int, minutes: int = Query(10, ge=1, le=60 * 24 * 30), db: Session = Depends(get_db)):
    return _call(service.snooze, db, rid, minutes)


@router.delete("/{rid}", status_code=204, summary="Delete a reminder")
def delete_reminder(rid: int, db: Session = Depends(get_db)):
    _call(service.delete_reminder, db, rid)
