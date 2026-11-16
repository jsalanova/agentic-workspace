from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.events import bus
from app.modules.kanban import service as kanban
from app.modules.kanban.service import Conflict, NotFound
from app.modules.skills import schemas, service

router = APIRouter(prefix="/api")


def _call(fn, *args):
    try:
        return fn(*args)
    except NotFound as e:
        raise HTTPException(404, str(e))
    except Conflict as e:
        raise HTTPException(409, str(e))


# ---------- Library ----------
@router.get("/skills", response_model=List[schemas.SkillOut], tags=["skills"], summary="List the skill library")
def list_skills(db: Session = Depends(get_db)):
    """All skills (global library). Use `effective` skills of your task/subtask, not this list, to know what to apply."""
    return service.list_skills(db)


@router.post("/skills", response_model=schemas.SkillDetail, status_code=201, tags=["skills"], summary="Create a skill")
def create_skill(body: schemas.SkillCreate, db: Session = Depends(get_db)):
    skill = _call(service.create_skill, db, body.name, body.description, body.body, body.files)
    bus.publish("skill.changed", None, {"id": skill.id})
    return skill


@router.post("/skills/import", response_model=schemas.SkillImportOut, status_code=201, tags=["skills"],
             summary="Import skills from a git repo")
def import_skills(body: schemas.SkillImport, db: Session = Depends(get_db)):
    """Clones an https repo and imports every folder with a SKILL.md (name/description from its frontmatter,
    other text files as references). Re-importing a skill with the same name updates it."""
    imported = _call(service.import_from_git, db, body.url, body.path)
    bus.publish("skill.changed", None, {})
    return {"imported": imported}


@router.get("/skills/{name}", response_model=schemas.SkillDetail, tags=["skills"], summary="Read a skill (SKILL.md)")
def read_skill(name: str, db: Session = Depends(get_db)):
    return _call(service.get_skill, db, name)


@router.put("/skills/{name}", response_model=schemas.SkillDetail, tags=["skills"], summary="Replace a skill")
def replace_skill(name: str, body: schemas.SkillCreate, db: Session = Depends(get_db)):
    skill = _call(service.replace_skill, db, name, body.description, body.body, body.files)
    bus.publish("skill.changed", None, {"id": skill.id})
    return skill


@router.delete("/skills/{name}", status_code=204, tags=["skills"], summary="Delete a skill")
def delete_skill(name: str, db: Session = Depends(get_db)):
    _call(service.delete_skill, db, name)
    bus.publish("skill.changed", None, {})


@router.get("/skills/{name}/files/{path:path}", response_model=schemas.SkillFileOut, tags=["skills"],
            summary="Read a reference file of a skill")
def read_skill_file(name: str, path: str, db: Session = Depends(get_db)):
    f = _call(service.get_file, db, name, path)
    return {"path": f.path, "content": f.content}


# ---------- Per project ----------
@router.get("/projects/{project_id}/skills", response_model=List[schemas.ProjectSkillOut], tags=["skills"],
            summary="Skills with their on/off state in a project")
def project_skills(project_id: int, db: Session = Depends(get_db)):
    return [{"skill": s, "enabled": on} for s, on in _call(service.project_skills, db, project_id)]


@router.put("/projects/{project_id}/skills/{skill_id}", status_code=204, tags=["skills"],
            summary="Enable or disable a skill in a project")
def set_project_skill(project_id: int, skill_id: int, body: schemas.EnabledBody, db: Session = Depends(get_db)):
    _call(service.set_project_skill, db, project_id, skill_id, body.enabled)
    bus.publish("skill.changed", project_id, {})


# ---------- Assignment ----------
@router.get("/tasks/{task_id}/skills", response_model=schemas.AssignedSkills, tags=["skills"],
            summary="Skills assigned to a task")
def task_skills(task_id: int, db: Session = Depends(get_db)):
    return service.task_skills_view(db, _call(kanban.get_task, db, task_id))


@router.put("/tasks/{task_id}/skills", response_model=schemas.AssignedSkills, tags=["skills"],
            summary="Set the skills of a task")
def set_task_skills(task_id: int, body: schemas.SkillIds, db: Session = Depends(get_db)):
    task = _call(kanban.get_task, db, task_id)
    _call(service.set_task_skills, db, task, body.skill_ids)
    bus.publish("task.updated", task.project_id, {"id": task.id})
    return service.task_skills_view(db, task)


@router.get("/subtasks/{subtask_id}/skills", response_model=schemas.AssignedSkills, tags=["skills"],
            summary="Skills that apply to a subtask")
def subtask_skills(subtask_id: int, db: Session = Depends(get_db)):
    """`effective` is what you must apply: the subtask's own skills, or the task's if it has none."""
    return service.subtask_skills_view(db, _call(kanban.get_subtask, db, subtask_id))


@router.put("/subtasks/{subtask_id}/skills", response_model=schemas.AssignedSkills, tags=["skills"],
            summary="Set the skills of a subtask (overrides the task's; empty list = inherit)")
def set_subtask_skills(subtask_id: int, body: schemas.SkillIds, db: Session = Depends(get_db)):
    subtask = _call(kanban.get_subtask, db, subtask_id)
    _call(service.set_subtask_skills, db, subtask, body.skill_ids)
    task = kanban.get_task(db, subtask.task_id)
    bus.publish("subtask.updated", task.project_id, {"id": subtask.id, "task_id": subtask.task_id})
    return service.subtask_skills_view(db, subtask)
