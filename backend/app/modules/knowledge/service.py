import logging
from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.modules.docs.models import TaskDoc
from app.modules.kanban.models import Task
from app.modules.kanban.service import Conflict, NotFound
from app.modules.knowledge import chunking, embedder, repo_indexer, vectorstore
from app.modules.knowledge.models import KnowledgeDoc
from app.modules.knowledge.schemas import Hit

log = logging.getLogger("knowledge")
MAX_BYTES = 512 * 1024


class Unavailable(Exception):
    """The vector store or the embedder cannot be reached."""


# ---- indexing -------------------------------------------------------------------------------------------------

def _index(source_key: str, text: str, base_payload: dict) -> int:
    pieces = chunking.chunk_markdown(text)
    if not pieces:
        vectorstore.replace_source(source_key, [], [])
        return 0
    emb = embedder.get_embedder()
    vectorstore.ensure_collection(emb.dim)
    title = base_payload.get("title", "")
    # The title and heading are embedded with each chunk so a fragment keeps its topic.
    texts = ["{}\n{}".format(" — ".join(x for x in (title, h) if x), t) for h, t in pieces]
    vectorstore.replace_source(source_key, [{**base_payload, "heading": h, "text": t} for h, t in pieces],
                               emb.embed(texts), emb.embed_sparse(texts))
    return len(pieces)


def _index_guide(g: KnowledgeDoc) -> int:
    return _index("guide:{}".format(g.id), g.content, {
        "kind": "guide", "project_id": g.project_id or 0, "guide_id": g.id, "title": g.title})


def _index_task_doc(db: Session, d: TaskDoc) -> int:
    task = db.get(Task, d.task_id)
    if task is None:
        return 0
    return _index("task:{}:{}".format(d.task_id, d.name), d.content, {
        "kind": "task_doc", "project_id": task.project_id, "task_id": d.task_id, "doc_name": d.name,
        "title": "{} / {}".format(task.title, d.name)})


def _safe(fn, *args):
    """Indexing is best effort: a down Qdrant must never block saving a guide or a task document."""
    try:
        return fn(*args)
    except Exception as e:  # noqa: BLE001
        log.warning("knowledge indexing skipped: %s", e)
        return 0


def on_task_doc_written(db: Session, doc: TaskDoc) -> None:
    _safe(_index_task_doc, db, doc)


def on_task_doc_deleted(task_id: int, name: str) -> None:
    _safe(lambda: vectorstore.delete_where(source_key="task:{}:{}".format(task_id, name)))


def on_task_deleted(task_id: int) -> None:
    _safe(lambda: vectorstore.delete_where(task_id=task_id))


def on_project_deleted(project_id: int) -> None:
    _safe(lambda: vectorstore.delete_where(project_id=project_id))


def on_repo_committed(db: Session, project_id: int, repo_id: int) -> None:
    """Best-effort incremental re-index of one repo after a task commit."""
    from app.modules.repos.models import Repo
    repo = db.get(Repo, repo_id)
    if repo:
        _safe(repo_indexer.index_repo_for_project, project_id, repo)


def index_project_repos(db: Session, project_id: int) -> dict:
    try:
        return repo_indexer.index_project_repos(db, project_id)
    except NotFound:
        raise
    except Exception as e:  # noqa: BLE001
        raise Unavailable(str(e))


# ---- guides CRUD ----------------------------------------------------------------------------------------------

def list_guides(db: Session, project_id: Optional[int] = None) -> List[KnowledgeDoc]:
    q = select(KnowledgeDoc).order_by(KnowledgeDoc.title)
    if project_id is not None:
        q = q.where((KnowledgeDoc.project_id == project_id) | (KnowledgeDoc.project_id.is_(None)))
    return list(db.scalars(q))


def get_guide(db: Session, guide_id: int) -> KnowledgeDoc:
    g = db.get(KnowledgeDoc, guide_id)
    if not g:
        raise NotFound("Guide {} not found.".format(guide_id))
    return g


def _check_size(content: str) -> None:
    if len(content.encode("utf-8")) > MAX_BYTES:
        raise Conflict("Guide too large (max {} KB).".format(MAX_BYTES // 1024))


def create_guide(db: Session, title: str, content: str, project_id: Optional[int]) -> KnowledgeDoc:
    from app.modules.kanban.models import Project
    if project_id is not None and db.get(Project, project_id) is None:
        raise NotFound("Project {} not found.".format(project_id))
    _check_size(content)
    g = KnowledgeDoc(title=title.strip(), content=content, project_id=project_id)
    db.add(g)
    db.commit()
    _safe(_index_guide, g)
    return g


def update_guide(db: Session, guide_id: int, title: Optional[str], content: Optional[str]) -> KnowledgeDoc:
    g = get_guide(db, guide_id)
    if title is not None:
        g.title = title.strip()
    if content is not None:
        _check_size(content)
        g.content = content
    db.commit()
    _safe(_index_guide, g)
    return g


def delete_guide(db: Session, guide_id: int) -> None:
    g = get_guide(db, guide_id)
    db.delete(g)
    db.commit()
    _safe(lambda: vectorstore.delete_where(source_key="guide:{}".format(guide_id)))


# ---- search / admin -------------------------------------------------------------------------------------------

def search(query: str, project_id: Optional[int], limit: int = 5) -> List[Hit]:
    try:
        emb = embedder.get_embedder()
        sparse = emb.embed_sparse_query(query) if settings.hybrid_search else None
        points = vectorstore.search(emb.embed_query(query), sparse, project_id, limit)
    except Exception as e:  # noqa: BLE001
        raise Unavailable(str(e))
    hits = []
    for p in points:
        pl = p.payload or {}
        hits.append(Hit(score=round(float(p.score), 4), kind=pl.get("kind", ""), title=pl.get("title", ""),
                        heading=pl.get("heading", ""), text=pl.get("text", ""),
                        project_id=pl.get("project_id") or None, task_id=pl.get("task_id"),
                        doc_name=pl.get("doc_name"), guide_id=pl.get("guide_id"),
                        repo_name=pl.get("repo_name"), file_path=pl.get("file_path")))
    return hits


def status() -> dict:
    name = "hash" if settings.embedder == "hash" else settings.embedding_model
    try:
        return {"ok": True, "embedder": name, "points": vectorstore.count()}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "embedder": name, "points": 0, "error": str(e)}


def reindex(db: Session) -> dict:
    """Rebuild the whole collection from the database and registered project repos."""
    from app.modules.kanban.models import Project
    try:
        emb = embedder.get_embedder()
        vectorstore.ensure_collection(emb.dim, recreate=True)
        guides = list(db.scalars(select(KnowledgeDoc)))
        docs = list(db.scalars(select(TaskDoc)))
        chunks = sum(_index_guide(g) for g in guides) + sum(_index_task_doc(db, d) for d in docs)
        repo_files = 0
        for p in db.scalars(select(Project)):
            res = repo_indexer.index_project_repos(db, p.id)
            repo_files += res["files"]
            chunks += res["chunks"]
    except Exception as e:  # noqa: BLE001
        raise Unavailable(str(e))
    return {"guides": len(guides), "task_docs": len(docs), "repo_files": repo_files, "chunks": chunks}


def project_of_task(db: Session, task_id: int) -> int:
    task = db.get(Task, task_id)
    if not task:
        raise NotFound("Task {} not found.".format(task_id))
    return task.project_id
