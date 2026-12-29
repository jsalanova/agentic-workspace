from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.kanban.service import Conflict, NotFound
from app.modules.templates import schemas, service

router = APIRouter(prefix="/api/templates", tags=["templates"])


def _call(fn, *args):
    try:
        return fn(*args)
    except NotFound as e:
        raise HTTPException(404, str(e))
    except Conflict as e:
        raise HTTPException(409, str(e))


@router.get("", response_model=List[schemas.TemplateOut], summary="List the templates (all kinds unless `kind` is given)")
def list_templates(kind: Optional[str] = Query(None, pattern="^(task|initiative)$"), db: Session = Depends(get_db)):
    return service.list_templates(db, kind)


@router.post("", response_model=schemas.TemplateOut, status_code=201, summary="Create a task template")
def create_template(body: schemas.TemplateIn, db: Session = Depends(get_db)):
    return _call(
        service.create_template,
        db,
        body.name,
        body.description,
        body.body,
        body.kind,
        body.default_skills,
        body.default_subtasks,
    )


@router.put("/{template_id}", response_model=schemas.TemplateOut, summary="Edit a task template")
def update_template(template_id: int, body: schemas.TemplateIn, db: Session = Depends(get_db)):
    return _call(
        service.update_template,
        db,
        template_id,
        body.name,
        body.description,
        body.body,
        body.kind,
        body.default_skills,
        body.default_subtasks,
    )


@router.delete("/{template_id}", status_code=204, summary="Delete a task template")
def delete_template(template_id: int, db: Session = Depends(get_db)):
    _call(service.delete_template, db, template_id)
