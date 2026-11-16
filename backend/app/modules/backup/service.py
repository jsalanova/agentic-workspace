"""Export/import of the global library (skills and global guides) as one zip, readable and diff-friendly.

Layout:  skills/<name>/SKILL.md (+ reference files)   guides/<id>-<slug>.md (frontmatter `title:`)
Per-project data (tasks, subtasks, project guides) is not part of the library and is not exported.
"""
import io
import re
import zipfile
from typing import Dict, List, Optional, Tuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from app.modules.kanban.service import Conflict
from app.modules.knowledge import service as knowledge
from app.modules.knowledge.models import KnowledgeDoc
from app.modules.skills import service as skills
from app.modules.skills.models import Skill

MAX_ZIP_BYTES = 50 * 1024 * 1024
MAX_ENTRIES = 2000
MODES = ("overwrite", "skip")


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60] or "guide"


# ---------- export ----------
def _skill_md(s: Skill) -> str:
    desc = "\n".join("  " + line for line in (s.description or "").splitlines() or [""])
    return "---\nname: {}\ndescription: |\n{}\n---\n\n{}\n".format(s.name, desc, (s.body or "").strip())


def _guide_md(g: KnowledgeDoc) -> str:
    return "---\ntitle: {}\n---\n{}".format(g.title.replace("\n", " "), g.content)


def export_zip(db: Session) -> Tuple[bytes, Dict[str, int]]:
    buf = io.BytesIO()
    all_skills = skills.list_skills(db)
    guides = list(db.scalars(select(KnowledgeDoc).where(KnowledgeDoc.project_id.is_(None)).order_by(KnowledgeDoc.id)))
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for s in all_skills:
            z.writestr("skills/{}/SKILL.md".format(s.name), _skill_md(s))
            for f in s.files:
                z.writestr("skills/{}/{}".format(s.name, f.path), f.content or "")
        for g in guides:
            z.writestr("guides/{:03d}-{}.md".format(g.id, _slug(g.title)), _guide_md(g))
    return buf.getvalue(), {"skills": len(all_skills), "guides": len(guides)}


# ---------- import ----------
def _split_guide(text: str, fallback_title: str) -> Tuple[str, str]:
    text = text.lstrip("\ufeff").replace("\r\n", "\n")
    if text.startswith("---\n"):
        end = text.find("\n---\n", 3)
        if end != -1:
            m = re.search(r"^title:[ \t]*(.+)$", text[4:end], re.M)
            if m:
                return m.group(1).strip().strip("\"'"), text[end + 5:]
    return fallback_title, text


def _read_zip(data: bytes) -> Dict[str, str]:
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise Conflict("Not a valid zip file.")
    infos = [i for i in z.infolist() if not i.is_dir()]
    if len(infos) > MAX_ENTRIES or sum(i.file_size for i in infos) > MAX_ZIP_BYTES:
        raise Conflict("Backup too large (max {} entries, {} MB).".format(MAX_ENTRIES, MAX_ZIP_BYTES // 2**20))
    out: Dict[str, str] = {}
    for i in infos:
        try:
            out[i.filename] = z.read(i).decode("utf-8")
        except UnicodeDecodeError:
            continue  # binary entries are not part of our format
    return out


def import_zip(db: Session, data: bytes, mode: str) -> Tuple[dict, List[int]]:
    """Returns (report, ids of guides to (re)index). `overwrite` updates items that exist, `skip` keeps them."""
    if mode not in MODES:
        raise Conflict("mode must be one of: {}.".format(", ".join(MODES)))
    entries = _read_zip(data)
    report = {"skills": {"created": 0, "updated": 0, "skipped": 0},
              "guides": {"created": 0, "updated": 0, "skipped": 0}, "errors": []}

    by_skill: Dict[str, Dict[str, str]] = {}
    guide_entries: List[Tuple[str, str]] = []
    for path, text in entries.items():
        parts = path.split("/")
        if parts[0] == "skills" and len(parts) >= 3:
            by_skill.setdefault(parts[1], {})["/".join(parts[2:])] = text
        elif parts[0] == "guides" and len(parts) == 2 and parts[1].endswith(".md"):
            guide_entries.append((parts[1], text))

    for name, files in sorted(by_skill.items()):
        try:
            if "SKILL.md" not in files:
                raise Conflict("missing SKILL.md")
            meta, body = skills.parse_skill_md(files.pop("SKILL.md"))
            existing = db.scalar(select(Skill).where(Skill.name == name))
            if existing and mode == "skip":
                report["skills"]["skipped"] += 1
                continue
            skills.upsert_skill(db, name, meta.get("description", ""), body, files,
                                existing.source if existing else "backup")
            db.commit()
            report["skills"]["updated" if existing else "created"] += 1
        except Conflict as e:
            db.rollback()
            report["errors"].append("skill {}: {}".format(name, e))

    to_index: List[int] = []
    for filename, text in sorted(guide_entries):
        stem = re.sub(r"^\d+-", "", filename[:-3])
        title, content = _split_guide(text, stem)
        try:
            if not title or not content.strip():
                raise Conflict("empty title or content")
            knowledge._check_size(content)
            existing = db.scalar(select(KnowledgeDoc).where(
                KnowledgeDoc.project_id.is_(None), KnowledgeDoc.title == title))
            if existing and mode == "skip":
                report["guides"]["skipped"] += 1
                continue
            if existing:
                if existing.content == content:
                    report["guides"]["skipped"] += 1
                    continue
                existing.content = content
                g = existing
            else:
                g = KnowledgeDoc(title=title, content=content, project_id=None)
                db.add(g)
            db.commit()
            to_index.append(g.id)
            report["guides"]["updated" if existing else "created"] += 1
        except Conflict as e:
            db.rollback()
            report["errors"].append("guide {}: {}".format(filename, e))
    return report, to_index


def index_guides(ids: List[int]) -> None:
    """Background job: embedding many guides on CPU takes minutes, so it must not hold the request."""
    with SessionLocal() as db:
        for gid in ids:
            g: Optional[KnowledgeDoc] = db.get(KnowledgeDoc, gid)
            if g is not None:
                knowledge._safe(knowledge._index_guide, g)
