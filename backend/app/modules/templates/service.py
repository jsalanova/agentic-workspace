import hashlib
from typing import List, Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.modules.kanban.service import Conflict, NotFound
from app.modules.templates.defaults import INITIATIVE_DOC, JIRA_TICKET, LEGACY_INITIATIVE_HASHES
from app.modules.templates.models import TaskTemplate


def list_templates(db: Session, kind: Optional[str] = None) -> List[TaskTemplate]:
    q = select(TaskTemplate).order_by(TaskTemplate.name)
    if kind:
        q = q.where(func.coalesce(TaskTemplate.kind, "task") == kind)  # NULL = created before kinds existed
    return list(db.scalars(q))


def get_template(db: Session, template_id: int) -> TaskTemplate:
    t = db.get(TaskTemplate, template_id)
    if not t:
        raise NotFound("Template {} not found.".format(template_id))
    return t


def _name_free(db: Session, name: str, own_id: int = 0) -> None:
    other = db.scalar(select(TaskTemplate).where(TaskTemplate.name == name))
    if other and other.id != own_id:
        raise Conflict("A template named '{}' already exists.".format(name))


def create_template(db: Session, name: str, description: str, body: str, kind: str = "task") -> TaskTemplate:
    name = name.strip()
    _name_free(db, name)
    t = TaskTemplate(name=name, description=description, body=body, kind=kind)
    db.add(t)
    db.commit()
    return t


def update_template(db: Session, template_id: int, name: str, description: str, body: str, kind: str = "task") -> TaskTemplate:
    t = get_template(db, template_id)
    name = name.strip()
    _name_free(db, name, t.id)
    t.name, t.description, t.body, t.kind = name, description, body, kind
    db.commit()
    return t


def delete_template(db: Session, template_id: int) -> None:
    db.delete(get_template(db, template_id))
    db.commit()


def seed_defaults(db: Session) -> None:
    """Gives a fresh install one example per kind to start from; never touches an existing library."""
    if db.scalar(select(TaskTemplate.id).limit(1)) is None:
        db.add(TaskTemplate(**JIRA_TICKET))
    if not list_templates(db, "initiative"):
        db.add(TaskTemplate(**INITIATIVE_DOC))
    else:  # the seeded template as shipped earlier (never edited) gets the stage sections
        old = db.scalar(select(TaskTemplate).where(TaskTemplate.name == INITIATIVE_DOC["name"]))
        if old and hashlib.sha256(old.body.encode()).hexdigest() in LEGACY_INITIATIVE_HASHES:
            old.body, old.description = INITIATIVE_DOC["body"], INITIATIVE_DOC["description"]
    db.commit()
