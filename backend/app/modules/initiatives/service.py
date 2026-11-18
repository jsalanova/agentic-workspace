import re
from typing import Dict, List, Optional, Tuple

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.initiatives import schemas
from app.modules.initiatives.models import Epic, Initiative, InitiativeFeature, InitiativeSection, InitiativeSource, SectionVersion
from app.modules.kanban.models import Project, Task, TaskStatus
from app.modules.kanban.service import Conflict, NotFound

_NOT_NULLABLE = {"name", "summary", "stage", "ticket", "description"}


def _progress(tasks: List[Task]) -> schemas.Progress:
    live = [t for t in tasks if not t.archived or t.status == TaskStatus.DONE]  # auto-archived DONE tasks still count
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
            if t.archived and t.status != TaskStatus.DONE:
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


def _replace_content(db: Session, s: InitiativeSection, content: str, author: str) -> None:
    """Sets the approved content, keeping the previous one (if any) in the history."""
    if content == s.content:
        return
    if s.content.strip():
        db.add(SectionVersion(section_id=s.id, content=s.content, author=s.updated_by))
    s.content, s.updated_by = content, author


def update_section(db: Session, s: InitiativeSection, data: schemas.SectionUpdate) -> InitiativeSection:
    changes = data.model_dump(exclude_unset=True, exclude={"author"})
    for k in ("title", "hint"):
        if changes.get(k) is not None:
            setattr(s, k, changes[k])
    if changes.get("content") is not None:
        _replace_content(db, s, changes["content"], data.author)
    db.commit()
    return s


def set_draft(db: Session, s: InitiativeSection, data: schemas.DraftIn) -> InitiativeSection:
    s.draft, s.draft_by, s.draft_at = data.content, data.author, datetime.now(timezone.utc).replace(tzinfo=None)
    db.commit()
    return s


def reject_draft(db: Session, s: InitiativeSection) -> InitiativeSection:
    s.draft = s.draft_by = s.draft_at = None
    db.commit()
    return s


def approve_draft(db: Session, s: InitiativeSection, edited: Optional[str]) -> InitiativeSection:
    content = edited if edited is not None else s.draft
    if content is None or not content.strip():
        raise Conflict("There is no draft to approve.")
    # approved as written by the drafter, or by the human when they edited it
    author = (s.draft_by or "agent") if edited is None or edited == s.draft else "human"
    _replace_content(db, s, content, author)
    s.draft = s.draft_by = s.draft_at = None
    db.commit()
    return s


def list_versions(db: Session, s: InitiativeSection) -> List[SectionVersion]:
    return list(db.scalars(select(SectionVersion).where(SectionVersion.section_id == s.id)
                           .order_by(SectionVersion.id.desc())))


def restore_version(db: Session, s: InitiativeSection, vid: int) -> InitiativeSection:
    v = db.get(SectionVersion, vid)
    if not v or v.section_id != s.id:
        raise NotFound("Version {} not found.".format(vid))
    _replace_content(db, s, v.content, "human")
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


def build_context(db: Session, i: Initiative) -> str:
    """Everything an agent needs to write the initiative overview: facts about the initiative and the state of its work."""
    from app.modules.kanban.models import SubtaskStatus
    by_epic = _tasks_of(db, [e.id for e in i.epics])
    out = ["# Initiative «{}»".format(i.name), ""]
    out.append("- Stage: {} · Jira ticket: {} · Start: {} · Target: {}".format(
        i.stage, i.ticket or "-", i.start_date or "-", i.target_date or "-"))
    prog = _initiative_out(i, by_epic)["progress"]
    out.append("- Progress: {}% ({}/{} tasks done){}".format(
        i.progress_override if i.progress_override is not None else prog.percent, prog.done, prog.total,
        " — manual override" if i.progress_override is not None else ""))
    out += ["", "## Summary", i.summary or "(none)", "", "## Epics and tasks"]
    if not i.epics:
        out.append("(no epics yet)")
    for e in i.epics:
        p = _progress(by_epic[e.id])
        out.append("")
        out.append("### Epic «{}» — {}/{} tasks done{}".format(
            e.name, p.done, p.total, " · target " + str(e.target_date) if e.target_date else ""))
        if e.description:
            out.append(e.description)
        for t in by_epic[e.id]:
            if t.archived:
                continue
            done = sum(1 for s in t.subtasks if s.status == SubtaskStatus.DONE)
            project = db.get(Project, t.project_id)
            out.append("- [{}] {} (project {}, {}, subtasks {}/{})".format(
                t.status.value, t.title, project.name if project else t.project_id, t.priority.value, done, len(t.subtasks)))
            if t.description.strip():
                out.append("    " + " ".join(t.description.split())[:400])
            for n in t.journal[-3:]:
                out.append("    · {}: {}".format(n.kind, " ".join(n.content.split())[:300]))
    out += ["", "## Features (id · status · title · epic)"]
    for f in i.features:
        out.append("- {} · {} · {} · {}".format(f.id, f.status, f.title, "epic {}".format(f.epic_id) if f.epic_id else "no epic"))
    if not i.features:
        out.append("(none)")
    out += ["", "## Document sections (id · title · state)"]
    for s in i.sections:
        state = "draft pending" if s.draft else ("written" if s.content.strip() else "empty")
        out.append("- {} · {} · {}".format(s.id, s.title, state))
    return "\n".join(out)


MAX_SOURCE_CHARS = 400_000


def _pdf_text(b64: str) -> str:
    import base64
    import io

    from pypdf import PdfReader
    try:
        reader = PdfReader(io.BytesIO(base64.b64decode(b64)))
        return "\n\n".join((p.extract_text() or "").strip() for p in reader.pages).strip()
    except Exception:
        raise Conflict("The file is not a readable PDF.")


def _source_out(s: InitiativeSource) -> dict:
    return {"id": s.id, "initiative_id": s.initiative_id, "name": s.name, "size": len(s.content), "created_at": s.created_at}


def list_sources(i: Initiative) -> List[dict]:
    return [_source_out(s) for s in i.sources]


def add_source(db: Session, i: Initiative, data: schemas.SourceIn) -> dict:
    text = _pdf_text(data.pdf_base64) if data.pdf_base64 else (data.content or "")
    if not text.strip():
        raise Conflict("The document has no text (a scanned PDF needs OCR first).")
    s = InitiativeSource(initiative_id=i.id, name=data.name.strip(), content=text[:MAX_SOURCE_CHARS])
    db.add(s)
    db.commit()
    return _source_out(s)


def get_source(db: Session, sid: int) -> InitiativeSource:
    s = db.get(InitiativeSource, sid)
    if not s:
        raise NotFound("Source {} not found.".format(sid))
    return s


def delete_source(db: Session, s: InitiativeSource) -> None:
    db.delete(s)
    db.commit()


# ---------- Features ----------

def get_feature(db: Session, fid: int) -> InitiativeFeature:
    f = db.get(InitiativeFeature, fid)
    if not f:
        raise NotFound("Feature {} not found.".format(fid))
    return f


def add_feature(db: Session, i: Initiative, data: schemas.FeatureCreate) -> InitiativeFeature:
    if data.source_id is not None:
        src = db.get(InitiativeSource, data.source_id)
        if not src or src.initiative_id != i.id:
            raise NotFound("Source {} not found in this initiative.".format(data.source_id))
    if any(f.title.strip().lower() == data.title.strip().lower() for f in i.features):
        raise Conflict("The feature «{}» already exists.".format(data.title))
    f = InitiativeFeature(initiative_id=i.id, position=len(i.features), **{**data.model_dump(), "title": data.title.strip()})
    db.add(f)
    db.commit()
    return f


def update_feature(db: Session, f: InitiativeFeature, data: schemas.FeatureUpdate) -> InitiativeFeature:
    for k, v in data.model_dump(exclude_unset=True).items():
        if v is not None:
            setattr(f, k, v)
    db.commit()
    return f


def delete_feature(db: Session, f: InitiativeFeature) -> None:
    db.delete(f)
    db.commit()


def accept_feature(db: Session, f: InitiativeFeature) -> InitiativeFeature:
    """Accepts the feature and gives it an epic (reusing the existing one when it was accepted before)."""
    if f.epic_id is None or db.get(Epic, f.epic_id) is None:
        text = "\n\n".join(x for x in (f.description, "Value: " + f.value if f.value else "") if x)
        e = Epic(initiative_id=f.initiative_id, name=f.title, description=text)
        db.add(e)
        db.flush()
        f.epic_id = e.id
    f.status = "ACCEPTED"
    db.commit()
    return f


def coverage(db: Session, i: Initiative) -> List[dict]:
    """Per feature, what is defined and where it shows up in the approved document."""
    by_epic = _tasks_of(db, [e.id for e in i.epics])
    epics = {e.id: e for e in i.epics}
    rows = []
    for f in i.features:
        e = epics.get(f.epic_id)
        needle = f.title.lower()
        rows.append({
            "feature_id": f.id, "title": f.title, "status": f.status, "epic_id": f.epic_id,
            "has_epic": e is not None,
            "has_criteria": bool(f.criteria.strip()),
            "has_dates": bool(e and e.target_date and (e.start_date or i.start_date)),
            "task_count": len([t for t in by_epic.get(f.epic_id, []) if not t.archived]),
            "open_questions": bool(f.questions.strip()),
            "in_sections": [s.id for s in i.sections if needle in (s.content or "").lower()],
        })
    return rows
