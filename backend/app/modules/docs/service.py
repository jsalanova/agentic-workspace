import re
from typing import List

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.docs.models import EpicDoc
from app.modules.kanban.service import Conflict, NotFound

NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
MAX_BYTES = 512 * 1024


def _check_name(name: str) -> None:
    if not NAME_RE.match(name):
        raise Conflict("Invalid document name '{}': use lowercase letters, digits, '-' or '_' (max 64).".format(name))


def list_docs(db: Session, epic_id: int) -> List[EpicDoc]:
    return list(db.scalars(select(EpicDoc).where(EpicDoc.epic_id == epic_id).order_by(EpicDoc.name)))


def get_doc(db: Session, epic_id: int, name: str) -> EpicDoc:
    doc = db.scalar(select(EpicDoc).where(EpicDoc.epic_id == epic_id, EpicDoc.name == name))
    if not doc:
        raise NotFound("Document '{}' not found in epic {}.".format(name, epic_id))
    return doc


def write_doc(db: Session, epic_id: int, name: str, content: str, author: str) -> EpicDoc:
    _check_name(name)
    if len(content.encode("utf-8")) > MAX_BYTES:
        raise Conflict("Document too large (max {} KB).".format(MAX_BYTES // 1024))
    doc = db.scalar(select(EpicDoc).where(EpicDoc.epic_id == epic_id, EpicDoc.name == name))
    if doc is None:
        doc = EpicDoc(epic_id=epic_id, name=name)
        db.add(doc)
    doc.content = content
    doc.updated_by = author
    db.commit()
    from app.modules.knowledge import service as knowledge
    knowledge.on_epic_doc_written(db, doc)
    return doc


def delete_doc(db: Session, epic_id: int, name: str) -> None:
    db.delete(get_doc(db, epic_id, name))
    db.commit()
    from app.modules.knowledge import service as knowledge
    knowledge.on_epic_doc_deleted(epic_id, name)
