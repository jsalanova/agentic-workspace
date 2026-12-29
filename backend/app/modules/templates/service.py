import hashlib
from typing import List, Optional

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.modules.kanban.models import Project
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


def _normalize_extras(kind: str, default_skills: Optional[List[str]], default_subtasks: Optional[list]):
    if kind != "task":
        return [], []
    seen = set()
    skills_clean: List[str] = []
    for s in default_skills or []:
        name = str(s).strip()
        if name and name not in seen:
            seen.add(name)
            skills_clean.append(name)
    subtasks_clean = []
    for st in default_subtasks or []:
        d = st.model_dump() if hasattr(st, "model_dump") else dict(st)
        title = str(d.get("title", "")).strip()
        if not title:
            continue
        prio = str(d.get("priority") or "MEDIUM").upper()
        if prio not in ("LOW", "MEDIUM", "HIGH", "CRITICAL"):
            prio = "MEDIUM"
        subtasks_clean.append({
            "title": title[:300],
            "description": str(d.get("description") or "").strip(),
            "priority": prio,
        })
    return skills_clean, subtasks_clean


def create_template(
    db: Session,
    name: str,
    description: str,
    body: str,
    kind: str = "task",
    default_skills: Optional[List[str]] = None,
    default_subtasks: Optional[list] = None,
) -> TaskTemplate:
    name = name.strip()
    _name_free(db, name)
    skills_clean, subtasks_clean = _normalize_extras(kind, default_skills, default_subtasks)
    t = TaskTemplate(
        name=name,
        description=description,
        body=body,
        kind=kind,
        default_skills=skills_clean,
        default_subtasks=subtasks_clean,
    )
    db.add(t)
    db.commit()
    return t


def update_template(
    db: Session,
    template_id: int,
    name: str,
    description: str,
    body: str,
    kind: str = "task",
    default_skills: Optional[List[str]] = None,
    default_subtasks: Optional[list] = None,
) -> TaskTemplate:
    t = get_template(db, template_id)
    name = name.strip()
    _name_free(db, name, t.id)
    skills_clean, subtasks_clean = _normalize_extras(kind, default_skills, default_subtasks)
    t.name, t.description, t.body, t.kind = name, description, body, kind
    t.default_skills = skills_clean
    t.default_subtasks = subtasks_clean
    db.commit()
    return t


def delete_template(db: Session, template_id: int) -> None:
    t = get_template(db, template_id)
    db.execute(update(Project).where(Project.default_template_id == t.id).values(default_template_id=None))
    db.delete(t)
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
