from typing import List, Literal

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.initiatives import export, schemas, service
from app.modules.kanban.service import Conflict, NotFound

router = APIRouter(prefix="/api", tags=["initiatives"])


def _call(fn, *args):
    try:
        return fn(*args)
    except NotFound as e:
        raise HTTPException(404, str(e))
    except Conflict as e:
        raise HTTPException(409, str(e))


@router.get("/initiatives", response_model=List[schemas.InitiativeOut], summary="List initiatives with progress")
def list_initiatives(db: Session = Depends(get_db)):
    return service.list_initiatives(db)


@router.post("/initiatives", response_model=schemas.InitiativeOut, status_code=201, summary="Create an initiative")
def create_initiative(b: schemas.InitiativeCreate, db: Session = Depends(get_db)):
    i = _call(service.create_initiative, db, b)
    return service.initiative_detail(db, i)


@router.get("/initiatives/{iid}", response_model=schemas.InitiativeDetail, summary="Initiative with epics and projects")
def get_initiative(iid: int, db: Session = Depends(get_db)):
    return service.initiative_detail(db, _call(service.get_initiative, db, iid))


@router.patch("/initiatives/{iid}", response_model=schemas.InitiativeDetail, summary="Edit an initiative")
def update_initiative(iid: int, b: schemas.InitiativeUpdate, db: Session = Depends(get_db)):
    i = _call(service.update_initiative, db, _call(service.get_initiative, db, iid), b)
    return service.initiative_detail(db, i)


@router.delete("/initiatives/{iid}", status_code=204, summary="Delete an initiative and its epics (tasks are kept)")
def delete_initiative(iid: int, db: Session = Depends(get_db)):
    _call(service.delete_initiative, db, _call(service.get_initiative, db, iid))


@router.post("/initiatives/{iid}/epics", response_model=schemas.EpicOut, status_code=201, summary="Create an epic")
def create_epic(iid: int, b: schemas.EpicCreate, db: Session = Depends(get_db)):
    e = _call(service.create_epic, db, _call(service.get_initiative, db, iid), b)
    return service.epic_detail(db, e)


@router.get("/epics", response_model=List[schemas.EpicRef], summary="All epics with their initiative (for pickers)")
def list_epics(db: Session = Depends(get_db)):
    return service.list_epics(db)


@router.get("/epics/{eid}", response_model=schemas.EpicDetail, summary="Epic with its tasks")
def get_epic(eid: int, db: Session = Depends(get_db)):
    return service.epic_detail(db, _call(service.get_epic, db, eid))


@router.patch("/epics/{eid}", response_model=schemas.EpicDetail, summary="Edit an epic")
def update_epic(eid: int, b: schemas.EpicUpdate, db: Session = Depends(get_db)):
    e = _call(service.update_epic, db, _call(service.get_epic, db, eid), b)
    return service.epic_detail(db, e)


@router.delete("/epics/{eid}", status_code=204, summary="Delete an epic (its tasks are kept, unassigned)")
def delete_epic(eid: int, db: Session = Depends(get_db)):
    _call(service.delete_epic, db, _call(service.get_epic, db, eid))


# ---------- Document sections ----------
@router.get("/initiatives/{iid}/sections", response_model=List[schemas.SectionOut], tags=["initiative-docs"],
            summary="Sections of the initiative document, in order")
def list_sections(iid: int, db: Session = Depends(get_db)):
    return service.list_sections(db, _call(service.get_initiative, db, iid))


@router.post("/initiatives/{iid}/sections", response_model=schemas.SectionOut, status_code=201,
             tags=["initiative-docs"], summary="Add a section at the end")
def add_section(iid: int, b: schemas.SectionIn, db: Session = Depends(get_db)):
    return service.add_section(db, _call(service.get_initiative, db, iid), b)


@router.put("/initiatives/{iid}/sections/order", response_model=List[schemas.SectionOut], tags=["initiative-docs"],
            summary="Reorder the sections")
def reorder_sections(iid: int, b: schemas.SectionOrder, db: Session = Depends(get_db)):
    return _call(service.reorder_sections, db, _call(service.get_initiative, db, iid), b.ids)


@router.post("/initiatives/{iid}/sections/from-template", response_model=List[schemas.SectionOut],
             tags=["initiative-docs"], summary="Add the sections of an initiative template that are missing")
def sections_from_template(iid: int, b: schemas.FromTemplate, db: Session = Depends(get_db)):
    return _call(service.sections_from_template, db, _call(service.get_initiative, db, iid), b.template_id)


@router.patch("/sections/{sid}", response_model=schemas.SectionOut, tags=["initiative-docs"], summary="Edit a section")
def update_section(sid: int, b: schemas.SectionUpdate, db: Session = Depends(get_db)):
    return service.update_section(db, _call(service.get_section, db, sid), b)


@router.delete("/sections/{sid}", status_code=204, tags=["initiative-docs"], summary="Delete a section")
def delete_section(sid: int, db: Session = Depends(get_db)):
    service.delete_section(db, _call(service.get_section, db, sid))


@router.put("/sections/{sid}/draft", response_model=schemas.SectionOut, tags=["initiative-docs"],
            summary="Propose new content for a section (pending until a human approves it)")
def set_draft(sid: int, b: schemas.DraftIn, db: Session = Depends(get_db)):
    return service.set_draft(db, _call(service.get_section, db, sid), b)


@router.delete("/sections/{sid}/draft", response_model=schemas.SectionOut, tags=["initiative-docs"],
               summary="Discard the pending draft")
def reject_draft(sid: int, db: Session = Depends(get_db)):
    return service.reject_draft(db, _call(service.get_section, db, sid))


@router.post("/sections/{sid}/approve", response_model=schemas.SectionOut, tags=["initiative-docs"],
             summary="Approve the draft (optionally edited): it becomes the content and the old one goes to the history")
def approve_draft(sid: int, b: schemas.ApproveIn, db: Session = Depends(get_db)):
    return _call(service.approve_draft, db, _call(service.get_section, db, sid), b.content)


@router.get("/sections/{sid}/versions", response_model=List[schemas.VersionOut], tags=["initiative-docs"],
            summary="Previous contents of a section, newest first")
def list_versions(sid: int, db: Session = Depends(get_db)):
    return service.list_versions(db, _call(service.get_section, db, sid))


@router.post("/sections/{sid}/versions/{vid}/restore", response_model=schemas.SectionOut, tags=["initiative-docs"],
             summary="Make a previous version the content again")
def restore_version(sid: int, vid: int, db: Session = Depends(get_db)):
    return _call(service.restore_version, db, _call(service.get_section, db, sid), vid)


@router.get("/initiatives/{iid}/context", response_model=schemas.InitiativeContext, tags=["initiative-docs"],
            summary="Everything an agent needs to update the initiative document")
def initiative_context(iid: int, db: Session = Depends(get_db)):
    return {"combined": service.build_context(db, _call(service.get_initiative, db, iid))}


@router.get("/initiatives/{iid}/roadmap", tags=["initiative-docs"], summary="Mermaid gantt of the epics with dates")
def initiative_roadmap(iid: int, db: Session = Depends(get_db)):
    i = _call(service.get_initiative, db, iid)
    return {"mermaid": export.roadmap(db, i), "flow": export.stage_flow(i)}


@router.get("/initiatives/{iid}/gaps", tags=["initiative-docs"], summary="What is missing in the initiative document")
def initiative_gaps(iid: int, db: Session = Depends(get_db)):
    return export.gaps(db, _call(service.get_initiative, db, iid))


@router.get("/initiatives/{iid}/export", tags=["initiative-docs"],
            summary="Approved document as Markdown or Jira wiki markup (pending drafts only with drafts=true, for previews)")
def initiative_export(iid: int, format: Literal["markdown", "jira"] = "markdown", drafts: bool = False, db: Session = Depends(get_db)):
    md = export.to_markdown(db, _call(service.get_initiative, db, iid), drafts)
    return {"format": format, "content": export.to_jira(md) if format == "jira" else md}


@router.get("/initiatives/{iid}/sources", response_model=List[schemas.SourceOut], tags=["initiative-docs"],
            summary="Documents brought for the agent to import")
def list_sources(iid: int, db: Session = Depends(get_db)):
    return service.list_sources(_call(service.get_initiative, db, iid))


@router.post("/initiatives/{iid}/sources", response_model=schemas.SourceOut, status_code=201, tags=["initiative-docs"],
             summary="Add a document (text, Markdown or a base64 PDF) to import into the sections")
def add_source(iid: int, b: schemas.SourceIn, db: Session = Depends(get_db)):
    return _call(service.add_source, db, _call(service.get_initiative, db, iid), b)


@router.get("/sources/{sid}", response_model=schemas.SourceDetail, tags=["initiative-docs"], summary="A source with its text")
def get_source(sid: int, db: Session = Depends(get_db)):
    s = _call(service.get_source, db, sid)
    return {**service._source_out(s), "content": s.content}


@router.delete("/sources/{sid}", status_code=204, tags=["initiative-docs"], summary="Delete a source")
def delete_source(sid: int, db: Session = Depends(get_db)):
    service.delete_source(db, _call(service.get_source, db, sid))


@router.get("/initiatives/{iid}/features", response_model=List[schemas.FeatureOut], tags=["initiative-features"],
            summary="Candidate features of the initiative")
def list_features(iid: int, db: Session = Depends(get_db)):
    return _call(service.get_initiative, db, iid).features


@router.post("/initiatives/{iid}/features", response_model=schemas.FeatureOut, status_code=201, tags=["initiative-features"],
             summary="Propose a feature (status PROPOSED until a human decides)")
def add_feature(iid: int, b: schemas.FeatureCreate, db: Session = Depends(get_db)):
    return _call(service.add_feature, db, _call(service.get_initiative, db, iid), b)


@router.patch("/features/{fid}", response_model=schemas.FeatureOut, tags=["initiative-features"], summary="Edit a feature or change its status")
def update_feature(fid: int, b: schemas.FeatureUpdate, db: Session = Depends(get_db)):
    return service.update_feature(db, _call(service.get_feature, db, fid), b)


@router.post("/features/{fid}/accept", response_model=schemas.FeatureOut, tags=["initiative-features"],
             summary="Accept the feature and create its epic")
def accept_feature(fid: int, db: Session = Depends(get_db)):
    return service.accept_feature(db, _call(service.get_feature, db, fid))


@router.delete("/features/{fid}", status_code=204, tags=["initiative-features"], summary="Delete a feature (its epic stays)")
def delete_feature(fid: int, db: Session = Depends(get_db)):
    service.delete_feature(db, _call(service.get_feature, db, fid))


@router.get("/initiatives/{iid}/coverage", tags=["initiative-features"],
            summary="Feature coverage matrix: epic, criteria, dates, tasks and presence in the document")
def feature_coverage(iid: int, db: Session = Depends(get_db)):
    return service.coverage(db, _call(service.get_initiative, db, iid))
