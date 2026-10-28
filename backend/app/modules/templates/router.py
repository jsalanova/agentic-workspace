from typing import List

from fastapi import APIRouter, Depends, HTTPException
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


@router.get("", response_model=List[schemas.TemplateOut], summary="List the epic templates")
def list_templates(db: Session = Depends(get_db)):
    return service.list_templates(db)


@router.post("", response_model=schemas.TemplateOut, status_code=201, summary="Create an epic template")
def create_template(body: schemas.TemplateIn, db: Session = Depends(get_db)):
    return _call(service.create_template, db, body.name, body.description, body.body)


@router.put("/{template_id}", response_model=schemas.TemplateOut, summary="Edit an epic template")
def update_template(template_id: int, body: schemas.TemplateIn, db: Session = Depends(get_db)):
    return _call(service.update_template, db, template_id, body.name, body.description, body.body)


@router.delete("/{template_id}", status_code=204, summary="Delete an epic template")
def delete_template(template_id: int, db: Session = Depends(get_db)):
    _call(service.delete_template, db, template_id)
