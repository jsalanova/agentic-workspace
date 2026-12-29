import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.core.config import settings
from app.core.database import init_db
from app.core.security import LocalOnlyMiddleware
from app.modules.backup.router import router as backup_router
from app.modules.initiatives.router import router as initiatives_router
from app.modules.kanban.router import router as kanban_router
from app.modules.repos.router import router as repos_router
from app.modules.docs.router import router as docs_router
from app.modules.knowledge.router import router as knowledge_router
from app.modules.skills.router import router as skills_router
from app.modules.reminders.router import router as reminders_router
from app.modules.templates.router import router as templates_router
from app.modules.workspace.router import router as workspace_router


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    from app.core.database import SessionLocal
    from app.modules.templates import service as templates
    with SessionLocal() as db:
        templates.seed_defaults(db)
    yield


app = FastAPI(
    title="Agentic Workspace",
    version="0.1.0",
    description=(
        "Local API for human + LLM agent collaboration. Hierarchy: Repo registry -> Project (one primary repo) "
        "-> Task (may touch extra repos) -> Subtask; Initiative -> Epic groups tasks across projects. Workflow: read GET /api/tasks/{id}/context, "
        "POST /api/tasks/{id}/branch, pick a subtask from GET /api/tasks/{id}/board (`ready_subtask_ids`), "
        "set IN_PROGRESS, commit, log notes, move to IN_REVIEW (runs verification); a human approves to DONE."
    ),
    lifespan=lifespan,
)
app.add_middleware(LocalOnlyMiddleware, allowed_hosts=settings.allowed_hosts)
app.include_router(repos_router)
app.include_router(kanban_router)
app.include_router(workspace_router)
app.include_router(skills_router)
app.include_router(docs_router)
app.include_router(knowledge_router)
app.include_router(templates_router)
app.include_router(reminders_router)
app.include_router(initiatives_router)
app.include_router(backup_router)


@app.get("/api/health", tags=["meta"])
def health():
    from app.core.database import LATEST_SCHEMA_VERSION, current_schema_version, engine
    schema_version = current_schema_version(engine)
    return {
        "status": "ok",
        "version": app.version,
        "schema_version": schema_version,
        "latest_schema_version": LATEST_SCHEMA_VERSION,
        "up_to_date": schema_version == LATEST_SCHEMA_VERSION,
    }


# Serve the built SPA (present in the Docker image); must be mounted last.
_static = os.path.join(os.path.dirname(__file__), "..", "static")
if os.path.isdir(_static):
    app.mount("/", StaticFiles(directory=_static, html=True), name="ui")
