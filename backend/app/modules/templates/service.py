from typing import List

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.kanban.service import Conflict, NotFound
from app.modules.templates.defaults import JIRA_TICKET
from app.modules.templates.models import TaskTemplate


def list_templates(db: Session) -> List[TaskTemplate]:
    return list(db.scalars(select(TaskTemplate).order_by(TaskTemplate.name)))


def get_template(db: Session, template_id: int) -> TaskTemplate:
    t = db.get(TaskTemplate, template_id)
    if not t:
        raise NotFound("Template {} not found.".format(template_id))
    return t


def _name_free(db: Session, name: str, own_id: int = 0) -> None:
    other = db.scalar(select(TaskTemplate).where(TaskTemplate.name == name))
    if other and other.id != own_id:
        raise Conflict("A template named '{}' already exists.".format(name))


def create_template(db: Session, name: str, description: str, body: str) -> TaskTemplate:
    name = name.strip()
    _name_free(db, name)
    t = TaskTemplate(name=name, description=description, body=body)
    db.add(t)
    db.commit()
    return t


def update_template(db: Session, template_id: int, name: str, description: str, body: str) -> TaskTemplate:
    t = get_template(db, template_id)
    name = name.strip()
    _name_free(db, name, t.id)
    t.name, t.description, t.body = name, description, body
    db.commit()
    return t


def delete_template(db: Session, template_id: int) -> None:
    db.delete(get_template(db, template_id))
    db.commit()


def seed_defaults(db: Session) -> None:
    """Gives a fresh install one example to start from; never touches an existing library."""
    if db.scalar(select(TaskTemplate.id).limit(1)) is None:
        db.add(TaskTemplate(**JIRA_TICKET))
        db.commit()
