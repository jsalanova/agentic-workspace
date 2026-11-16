import re
from typing import Dict, List, Optional, Tuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.initiatives import schemas
from app.modules.initiatives.models import Epic, Initiative, InitiativeSection
from app.modules.kanban.models import Project, Task, TaskStatus
from app.modules.kanban.service import Conflict, NotFound

_NOT_NULLABLE = {"name", "summary", "stage", "ticket", "description"}


def _progress(tasks: List[Task]) -> schemas.Progress:
    live = [t for t in tasks if not t.archived]
    done = sum(1 for t in live if t.status == TaskStatus.DONE)
    return schemas.Progress(total=len(live), done=done, percent=round(100 * done / len(live)) if live else 0)


def _tasks_of(db: Session, epic_ids: List[int]) -> Dict[int, List[Task]]:
    by_epic: Dict[int, List[Task]] = {i: [] for i in epic_ids}
    if epic_ids:
        for t in db.scalars(select(Task).where(Task.epic_id.in_(epic_ids)).order_by(Task.id)):
            by_epic[t.epic_id].append(t)
    return by_epic


def get_initiative(db: Session, iid: int) -> Initiative:
    i = db.get(Initiative, iid)
    if not i:
        raise NotFound("Initiative {} not found.".format(iid))
    return i


def get_epic(db: Session, eid: int) -> Epic:
    e = db.get(Epic, eid)
    if not e:
        raise NotFound("Epic {} not found.".format(eid))
    return e


def _unique_name(db: Session, name: str, exclude_id: Optional[int] = None) -> None:
    other = db.scalar(select(Initiative).where(Initiative.name == name))
    if other and other.id != exclude_id:
        raise Conflict("An initiative named '{}' already exists.".format(name))


def _initiative_out(i: Initiative, by_epic: Dict[int, List[Task]]) -> dict:
    tasks = [t for e in i.epics for t in by_epic.get(e.id, [])]
    progress = _progress(tasks)
    if i.progress_override is not None:
        progress.percent = i.progress_override
    return dict(
        schemas.InitiativeOut.model_validate(i).model_dump(),
        epic_count=len(i.epics),
        progress=progress,
        project_ids=sorted({t.project_id for t in tasks}),
    )


def list_initiatives(db: Session) -> List[schemas.InitiativeOut]:
    items = list(db.scalars(select(Initiative).order_by(Initiative.id)))
    by_epic = _tasks_of(db, [e.id for i in items for e in i.epics])
    return [schemas.InitiativeOut(**_initiative_out(i, by_epic)) for i in items]


def initiative_detail(db: Session, i: Initiative) -> schemas.InitiativeDetail:
    by_epic = _tasks_of(db, [e.id for e in i.epics])
    projects: Dict[int, dict] = {}
    for tasks in by_epic.values():
        for t in tasks:
            if t.archived:
                continue
            p = projects.setdefault(t.project_id, {"id": t.project_id, "name": db.get(Project, t.project_id).name,
                                                   "tasks": 0, "done": 0})
            p["tasks"] += 1
            p["done"] += t.status == TaskStatus.DONE
    epics = [schemas.EpicOut(**dict(schemas.EpicOut.model_validate(e).model_dump(),
                                    progress=_progress(by_epic[e.id]))) for e in i.epics]
    return schemas.InitiativeDetail(**_initiative_out(i, by_epic), epics=epics,
                                    projects=sorted(projects.values(), key=lambda p: p["name"]))


def list_epics(db: Session) -> List[schemas.EpicRef]:
    rows = db.scalars(select(Epic).order_by(Epic.initiative_id, Epic.id))
    return [schemas.EpicRef(id=e.id, name=e.name, initiative_id=e.initiative_id, initiative_name=e.initiative.name)
            for e in rows]


def epic_detail(db: Session, e: Epic) -> schemas.EpicDetail:
    tasks = _tasks_of(db, [e.id])[e.id]
    return schemas.EpicDetail(**dict(schemas.EpicOut.model_validate(e).model_dump(), progress=_progress(tasks)),
                              tasks=[schemas.TaskOut.model_validate(t) for t in tasks])


def create_initiative(db: Session, data: schemas.InitiativeCreate) -> Initiative:
    from app.modules.templates.service import get_template, list_templates
    _unique_name(db, data.name)
    if data.template_id is not None:
        template = get_template(db, data.template_id)
    else:
        found = list_templates(db, "initiative")
        template = found[0] if found else None
    i = Initiative(**data.model_dump(exclude={"template_id"}))
    db.add(i)
    db.flush()
    if template:
        _add_template_sections(db, i, template.body)
    db.commit()
    return i


def _apply(obj, changes: dict) -> None:
    for k, v in changes.items():
        if v is None and k in _NOT_NULLABLE:
            continue
        setattr(obj, k, v)


def update_initiative(db: Session, i: Initiative, data: schemas.InitiativeUpdate) -> Initiative:
    changes = data.model_dump(exclude_unset=True)
    if changes.get("name"):
        _unique_name(db, changes["name"], i.id)
    _apply(i, changes)
    db.commit()
    return i


def delete_initiative(db: Session, i: Initiative) -> None:
    db.delete(i)  # tasks keep existing: their epic_id is set to NULL by the FK
    db.commit()


def create_epic(db: Session, i: Initiative, data: schemas.EpicCreate) -> Epic:
    e = Epic(initiative_id=i.id, **data.model_dump())
    db.add(e)
    db.commit()
    return e


def update_epic(db: Session, e: Epic, data: schemas.EpicUpdate) -> Epic:
    _apply(e, data.model_dump(exclude_unset=True))
    db.commit()
    return e


def delete_epic(db: Session, e: Epic) -> None:
    db.delete(e)
    db.commit()


# ---------- Document sections ----------
def parse_template(body: str) -> List[Tuple[str, str]]:
    """`## Title` starts a section; the lines under it are its guidance. Text before the first one is ignored."""
    sections: List[Tuple[str, List[str]]] = []
    for line in body.splitlines():
        m = re.match(r"^##\s+(.+?)\s*$", line)
        if m:
            sections.append((m.group(1), []))
        elif sections:
            sections[-1][1].append(line)
    return [(t, "\n".join(lines).strip()) for t, lines in sections]


def _add_template_sections(db: Session, i: Initiative, body: str) -> int:
    have = {s.title.lower() for s in i.sections}
    pos = max((s.position for s in i.sections), default=-1) + 1
    added = 0
    for title, hint in parse_template(body):
        if title.lower() in have:
            continue
        db.add(InitiativeSection(initiative_id=i.id, position=pos, title=title, hint=hint))
        pos += 1
        added += 1
    db.flush()
    db.refresh(i)
    return added


def list_sections(db: Session, i: Initiative) -> List[InitiativeSection]:
    return list(i.sections)


def get_section(db: Session, sid: int) -> InitiativeSection:
    s = db.get(InitiativeSection, sid)
    if not s:
        raise NotFound("Section {} not found.".format(sid))
    return s


def add_section(db: Session, i: Initiative, data: schemas.SectionIn) -> InitiativeSection:
    pos = max((s.position for s in i.sections), default=-1) + 1
    s = InitiativeSection(initiative_id=i.id, position=pos, **data.model_dump())
    db.add(s)
    db.commit()
    return s


def update_section(db: Session, s: InitiativeSection, data: schemas.SectionUpdate) -> InitiativeSection:
    changes = data.model_dump(exclude_unset=True, exclude={"author"})
    for k, v in changes.items():
        if v is not None:
            setattr(s, k, v)
    if "content" in changes:
        s.updated_by = data.author
    db.commit()
    return s


def delete_section(db: Session, s: InitiativeSection) -> None:
    db.delete(s)
    db.commit()


def reorder_sections(db: Session, i: Initiative, ids: List[int]) -> List[InitiativeSection]:
    by_id = {s.id: s for s in i.sections}
    if sorted(ids) != sorted(by_id):
        raise Conflict("`ids` must list every section of the initiative exactly once.")
    for pos, sid in enumerate(ids):
        by_id[sid].position = pos
    db.commit()
    db.refresh(i)
    return list(i.sections)


def sections_from_template(db: Session, i: Initiative, template_id: int) -> List[InitiativeSection]:
    from app.modules.templates.service import get_template
    t = get_template(db, template_id)
    if (t.kind or "task") != "initiative":
        raise Conflict("Template '{}' is not an initiative template.".format(t.name))
    _add_template_sections(db, i, t.body)
    db.commit()
    return list(i.sections)
