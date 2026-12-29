from datetime import datetime
import os
import tempfile

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session

from app.core.database import engine, get_db, system_status
from app.core.events import bus
from app.core.migrations import hot_backup_sqlite, _sqlite_path
from app.modules.backup import service
from app.modules.kanban.service import Conflict

router = APIRouter(prefix="/api/backup", tags=["backup"])


@router.get("/system-status", summary="Database schema version, migration history, integrity, and auto-backups")
def get_system_status():
    return system_status(engine)


@router.get("/db-snapshot", summary="Download a consistent hot snapshot of the full SQLite database")
def download_db_snapshot():
    path = _sqlite_path(engine)
    if not path or not os.path.isfile(path):
        raise HTTPException(409, "No file-backed SQLite database available to snapshot.")
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tf:
        tmp = tf.name
    try:
        hot_backup_sqlite(path, tmp)
        with open(tmp, "rb") as f:
            data = f.read()
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    name = "aw-db-{}.db".format(datetime.now().strftime("%Y%m%d-%H%M%S"))
    return Response(data, media_type="application/octet-stream", headers={
        "Content-Disposition": 'attachment; filename="{}"'.format(name),
        "Access-Control-Expose-Headers": "Content-Disposition",
    })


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
