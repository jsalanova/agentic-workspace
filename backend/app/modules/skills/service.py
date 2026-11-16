import os
import re
import subprocess
import tempfile
from pathlib import Path, PurePosixPath
from typing import Dict, List, Optional, Tuple
from urllib.parse import urlparse

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.modules.kanban import service as kanban
from app.modules.kanban.models import Task, Subtask
from app.modules.kanban.service import Conflict, NotFound
from app.modules.skills.models import TaskSkill, ProjectSkillDisabled, Skill, SkillFile, SubtaskSkill

NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
MAX_FILE_BYTES = 512 * 1024
MAX_FILES = 200
IGNORED_DIRS = {".git", "node_modules", "__pycache__"}


# ---------- Parsing ----------
def parse_skill_md(text: str) -> Tuple[Dict[str, str], str]:
    """Split a SKILL.md into (frontmatter dict, body). Supports `key: value` and `>`/`|` block scalars."""
    text = text.lstrip("\ufeff")
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}, text.strip()
    end = next((i for i in range(1, len(lines)) if lines[i].strip() == "---"), None)
    if end is None:
        return {}, text.strip()
    meta: Dict[str, str] = {}
    key: Optional[str] = None
    block: List[str] = []
    folded = False

    def flush():
        if key is not None and block:
            meta[key] = (" " if folded else "\n").join(s.strip() for s in block).strip()

    for raw in lines[1:end]:
        m = re.match(r"^([A-Za-z0-9_-]+):\s*(.*)$", raw)
        if m and not raw.startswith((" ", "\t")):
            flush()
            key, value, block = m.group(1), m.group(2).strip(), []
            if value in (">", "|", ">-", "|-"):
                folded = value.startswith(">")
            else:
                meta[key] = value.strip("\"'")
                key = None
        elif key is not None:
            block.append(raw)
    flush()
    return meta, "\n".join(lines[end + 1:]).strip()


def _clean_path(path: str) -> str:
    p = PurePosixPath(path.replace("\\", "/"))
    if p.is_absolute() or ".." in p.parts or not p.parts or any(part in IGNORED_DIRS for part in p.parts):
        raise Conflict("Invalid file path '{}'.".format(path))
    return str(p)


def _check_name(name: str) -> str:
    if not NAME_RE.match(name):
        raise Conflict("Invalid skill name '{}': use lowercase letters, digits, '-' or '_' (max 64).".format(name))
    return name


# ---------- Library ----------
def list_skills(db: Session) -> List[Skill]:
    return list(db.scalars(select(Skill).order_by(Skill.name)))


def get_skill(db: Session, name: str) -> Skill:
    skill = db.scalar(select(Skill).where(Skill.name == name))
    if not skill:
        raise NotFound("Skill '{}' not found.".format(name))
    return skill


def get_skill_by_id(db: Session, skill_id: int) -> Skill:
    skill = db.get(Skill, skill_id)
    if not skill:
        raise NotFound("Skill {} not found.".format(skill_id))
    return skill


def get_file(db: Session, name: str, path: str) -> SkillFile:
    skill = get_skill(db, name)
    f = db.scalar(select(SkillFile).where(SkillFile.skill_id == skill.id, SkillFile.path == _clean_path(path)))
    if not f:
        raise NotFound("File '{}' not found in skill '{}'. Available: {}".format(
            path, name, ", ".join(skill.file_paths) or "none"))
    return f


def upsert_skill(db: Session, name: str, description: str, body: str, files: Dict[str, str], source: str) -> Skill:
    """Create the skill or replace its content (same name = update). Does not commit."""
    _check_name(name)
    if len(files) > MAX_FILES:
        raise Conflict("Too many files (max {}).".format(MAX_FILES))
    clean = {_clean_path(p): c for p, c in files.items()}
    if "SKILL.md" in clean:
        raise Conflict("SKILL.md is the skill body, not a reference file.")
    skill = db.scalar(select(Skill).where(Skill.name == name))
    if skill is None:
        skill = Skill(name=name)
        db.add(skill)
    skill.description, skill.body, skill.source = description, body, source
    skill.files = []
    db.flush()  # delete old rows before inserting same-path ones (unique constraint)
    skill.files = [SkillFile(path=p, content=c) for p, c in sorted(clean.items())]
    db.flush()
    return skill


def create_skill(db: Session, name: str, description: str, body: str, files: Dict[str, str]) -> Skill:
    if db.scalar(select(Skill.id).where(Skill.name == name)):
        raise Conflict("Skill '{}' already exists; use PUT to replace it.".format(name))
    skill = upsert_skill(db, name, description, body, files, "manual")
    db.commit()
    return skill


def replace_skill(db: Session, name: str, description: str, body: str, files: Dict[str, str]) -> Skill:
    skill = get_skill(db, name)
    skill = upsert_skill(db, skill.name, description, body, files, skill.source)
    db.commit()
    return skill


def delete_skill(db: Session, name: str) -> None:
    db.delete(get_skill(db, name))
    db.commit()


# ---------- Import from git ----------
def _read_text(path: Path) -> Optional[str]:
    try:
        if path.stat().st_size > MAX_FILE_BYTES:
            return None
        return path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return None


def _collect(skill_dir: Path) -> Dict[str, str]:
    files: Dict[str, str] = {}
    for root, dirs, names in os.walk(skill_dir):
        dirs[:] = [d for d in dirs if d not in IGNORED_DIRS and not (Path(root) / d / "SKILL.md").exists()]
        for n in names:
            full = Path(root) / n
            rel = full.relative_to(skill_dir).as_posix()
            if rel == "SKILL.md" or full.is_symlink():
                continue
            text = _read_text(full)
            if text is not None:
                files[rel] = text
    return files


def import_from_git(db: Session, url: str, subpath: Optional[str] = None) -> List[Skill]:
    """Clone a repo (https only) and import every folder that contains a SKILL.md."""
    u = urlparse(url)
    if u.scheme != "https" or not u.hostname or u.username or u.password:
        raise Conflict("Only plain https git URLs are supported (no credentials).")
    sub = _clean_path(subpath) if subpath else None
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_ALLOW_PROTOCOL="https")
    with tempfile.TemporaryDirectory(prefix="aw-skills-") as tmp:
        try:
            res = subprocess.run(["git", "clone", "--depth", "1", "--quiet", "--", url, tmp + "/repo"],
                                 capture_output=True, text=True, timeout=120, env=env)
        except subprocess.TimeoutExpired:
            raise Conflict("git clone timed out.")
        if res.returncode != 0:
            raise Conflict("git clone failed: {}".format(res.stderr.strip()[-300:]))
        base = Path(tmp) / "repo"
        start = (base / sub) if sub else base
        if not start.is_dir():
            raise Conflict("Path '{}' not found in the repo.".format(subpath))
        found = []
        for root, dirs, names in os.walk(start):
            dirs[:] = [d for d in dirs if d not in IGNORED_DIRS]
            if "SKILL.md" in names:
                found.append(Path(root))
        if not found:
            raise Conflict("No SKILL.md found in {}.".format(url))
        out = []
        for d in sorted(found):
            text = _read_text(d / "SKILL.md")
            if text is None:
                continue
            meta, body = parse_skill_md(text)
            name = (meta.get("name") or d.name).strip().lower()
            out.append(upsert_skill(db, name, meta.get("description", ""), body, _collect(d), url))
        db.commit()
        return out


# ---------- Per project ----------
def project_skills(db: Session, project_id: int) -> List[Tuple[Skill, bool]]:
    kanban.get_project(db, project_id)
    disabled = set(db.scalars(select(ProjectSkillDisabled.skill_id).where(ProjectSkillDisabled.project_id == project_id)))
    return [(s, s.id not in disabled) for s in list_skills(db)]


def set_project_skill(db: Session, project_id: int, skill_id: int, enabled: bool) -> None:
    kanban.get_project(db, project_id)
    get_skill_by_id(db, skill_id)
    db.execute(delete(ProjectSkillDisabled).where(
        ProjectSkillDisabled.project_id == project_id, ProjectSkillDisabled.skill_id == skill_id))
    if not enabled:
        db.add(ProjectSkillDisabled(project_id=project_id, skill_id=skill_id))
    db.commit()


# ---------- Assignment ----------
def _skills_by_ids(db: Session, ids: List[int]) -> List[Skill]:
    ids = sorted(set(ids))
    found = list(db.scalars(select(Skill).where(Skill.id.in_(ids)).order_by(Skill.name))) if ids else []
    missing = set(ids) - {s.id for s in found}
    if missing:
        raise NotFound("Skill(s) not found: {}".format(sorted(missing)))
    return found


def _enabled_ids(db: Session, project_id: int) -> set:
    return {s.id for s, on in project_skills(db, project_id) if on}


def task_assigned(db: Session, task_id: int) -> List[Skill]:
    ids = list(db.scalars(select(TaskSkill.skill_id).where(TaskSkill.task_id == task_id)))
    return _skills_by_ids(db, ids)


def subtask_assigned(db: Session, subtask_id: int) -> List[Skill]:
    ids = list(db.scalars(select(SubtaskSkill.skill_id).where(SubtaskSkill.subtask_id == subtask_id)))
    return _skills_by_ids(db, ids)


def set_task_skills(db: Session, task: Task, skill_ids: List[int]) -> None:
    skills = _skills_by_ids(db, skill_ids)
    db.execute(delete(TaskSkill).where(TaskSkill.task_id == task.id))
    db.add_all([TaskSkill(task_id=task.id, skill_id=s.id) for s in skills])
    db.commit()


def assign_defaults(db: Session, task: Task) -> None:
    """New tasks start with every skill the project has enabled, so agents can follow the workflow from day one."""
    set_task_skills(db, task, [s.id for s, on in project_skills(db, task.project_id) if on])


def set_subtask_skills(db: Session, subtask: Subtask, skill_ids: List[int]) -> None:
    skills = _skills_by_ids(db, skill_ids)
    db.execute(delete(SubtaskSkill).where(SubtaskSkill.subtask_id == subtask.id))
    db.add_all([SubtaskSkill(subtask_id=subtask.id, skill_id=s.id) for s in skills])
    db.commit()


def task_skills_view(db: Session, task: Task) -> Dict:
    assigned = task_assigned(db, task.id)
    enabled = _enabled_ids(db, task.project_id)
    return {"assigned": assigned, "effective": [s for s in assigned if s.id in enabled], "inherited": False}


def subtask_skills_view(db: Session, subtask: Subtask) -> Dict:
    own = subtask_assigned(db, subtask.id)
    task = kanban.get_task(db, subtask.task_id)
    source = own if own else task_assigned(db, task.id)
    enabled = _enabled_ids(db, task.project_id)
    return {"assigned": own, "effective": [s for s in source if s.id in enabled], "inherited": not own}
