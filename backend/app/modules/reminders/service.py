import calendar
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.kanban.models import Project
from app.modules.kanban.service import NotFound
from app.modules.reminders.models import Reminder


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def list_reminders(db: Session) -> List[Reminder]:
    # open ones first (by due date, undated last), then the done ones, newest first
    items = list(db.scalars(select(Reminder)))
    far = datetime.max
    open_ = sorted((r for r in items if not r.done), key=lambda r: (r.due_at or far, r.id))
    done = sorted((r for r in items if r.done), key=lambda r: r.id, reverse=True)
    return open_ + done


def get_reminder(db: Session, rid: int) -> Reminder:
    r = db.get(Reminder, rid)
    if not r:
        raise NotFound("Reminder {} not found.".format(rid))
    return r


def _check_project(db: Session, project_id: Optional[int]) -> None:
    if project_id is not None and not db.get(Project, project_id):
        raise NotFound("Project {} not found.".format(project_id))


def create_reminder(db: Session, title, notes, due_at, repeat, project_id) -> Reminder:
    _check_project(db, project_id)
    r = Reminder(title=title.strip(), notes=notes, due_at=due_at, repeat=repeat if due_at else "none", project_id=project_id)
    db.add(r)
    db.commit()
    return r


def update_reminder(db: Session, rid, title, notes, due_at, repeat, project_id) -> Reminder:
    r = get_reminder(db, rid)
    _check_project(db, project_id)
    if due_at != r.due_at:
        r.notified_at = None  # a new time notifies again
    r.title, r.notes, r.due_at, r.project_id = title.strip(), notes, due_at, project_id
    r.repeat = repeat if due_at else "none"
    db.commit()
    return r


def delete_reminder(db: Session, rid: int) -> None:
    db.delete(get_reminder(db, rid))
    db.commit()


def _add_months(d: datetime, n: int) -> datetime:
    m = d.month - 1 + n
    y, m = d.year + m // 12, m % 12 + 1
    return d.replace(year=y, month=m, day=min(d.day, calendar.monthrange(y, m)[1]))


def _next_due(r: Reminder) -> datetime:
    step = {"daily": timedelta(days=1), "weekly": timedelta(weeks=1)}.get(r.repeat)
    now, d = _now(), r.due_at
    while d <= now:  # skip the occurrences missed while it was pending
        d = d + step if step else _add_months(d, 1)
    return d


def set_done(db: Session, rid: int, done: bool) -> Reminder:
    r = get_reminder(db, rid)
    if done and r.repeat != "none" and r.due_at:
        r.due_at, r.notified_at = _next_due(r), None  # recurring: it comes back at the next occurrence
        r.last_done_at = datetime.now(timezone.utc).replace(tzinfo=None)
    else:
        r.done = done
    db.commit()
    return r


def snooze(db: Session, rid: int, minutes: int) -> Reminder:
    r = get_reminder(db, rid)
    r.due_at, r.notified_at, r.done = _now() + timedelta(minutes=minutes), None, False
    db.commit()
    return r


def claim_due(db: Session) -> List[Reminder]:
    """Reminders that are due and not notified yet; marks them as notified so the host notifies each only once."""
    now = _now()
    rows = list(db.scalars(select(Reminder).where(
        Reminder.done.is_(False), Reminder.notified_at.is_(None), Reminder.due_at.is_not(None), Reminder.due_at <= now
    ).order_by(Reminder.due_at)))
    for r in rows:
        r.notified_at = now
    db.commit()
    return rows
