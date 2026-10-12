import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.core.database import init_db
from app.modules.kanban.router import router as kanban_router
from app.modules.workspace.router import router as workspace_router


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="Agentic Workspace",
    version="0.1.0",
    description=(
        "Local API for human + LLM agent collaboration. Workflow: read context "
        "(GET /api/projects/{id}/context), pick a task from GET /api/projects/{id}/board "
        "(`ready_task_ids`), set IN_PROGRESS, log notes, move to IN_REVIEW; a human approves to DONE."
    ),
    lifespan=lifespan,
)
app.include_router(kanban_router)
app.include_router(workspace_router)


@app.get("/api/health", tags=["meta"])
def health():
    return {"status": "ok"}


# Serve the built SPA (present in the Docker image); must be mounted last.
_static = os.path.join(os.path.dirname(__file__), "..", "static")
if os.path.isdir(_static):
    app.mount("/", StaticFiles(directory=_static, html=True), name="ui")
