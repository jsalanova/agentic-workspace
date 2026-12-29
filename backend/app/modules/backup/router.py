from datetime import datetime

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.events import bus
from app.modules.backup import service
from app.modules.kanban.service import Conflict

router = APIRouter(prefix="/api/backup", tags=["backup"])


@router.get("/export", summary="Download the skills and global guides as a zip")
def export_backup(db: Session = Depends(get_db)):
    """Skills (SKILL.md + reference files) and global guides. Project data (tasks, subtasks) is not included."""
    data, counts = service.export_zip(db)
    name = "aw-backup-{}.zip".format(datetime.now().strftime("%Y%m%d-%H%M%S"))
    return Response(data, media_type="application/zip", headers={
        "Content-Disposition": 'attachment; filename="{}"'.format(name),
        "X-AW-Skills": str(counts["skills"]),
        "X-AW-Guides": str(counts["guides"]),
        "X-AW-Templates": str(counts["templates"]),
        "Access-Control-Expose-Headers": "Content-Disposition, X-AW-Skills, X-AW-Guides, X-AW-Templates"})


@router.post("/import", summary="Restore skills and global guides from a backup zip")
async def import_backup(request: Request, background: BackgroundTasks, mode: str = Query("overwrite"),
                        db: Session = Depends(get_db)):
    """Send the zip as the raw request body (`Content-Type: application/zip`). Skills match by name and guides by
    title. `mode=overwrite` updates what exists, `mode=skip` keeps it. Guides are re-indexed in the background."""
    data = await request.body()
    if not data:
        raise HTTPException(400, "Empty body: send the zip as the raw request body.")
    try:
        report, ids = service.import_zip(db, data, mode)
    except Conflict as e:
        raise HTTPException(409, str(e))
    if ids:
        background.add_task(service.index_guides, ids)
    bus.publish("skill.changed", None, {})
    return {**report, "reindexing_guides": len(ids)}
