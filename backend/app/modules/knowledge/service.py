import logging
from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.modules.docs.models import TaskDoc
from app.modules.kanban.models import Project, Task, TaskNote
from app.modules.kanban.service import Conflict, NotFound
from app.modules.knowledge import chunking, embedder, repo_indexer, seed_guides, vectorstore
from app.modules.knowledge.models import KnowledgeDoc
from app.modules.knowledge.schemas import Hit

log = logging.getLogger("knowledge")
MAX_BYTES = 512 * 1024
VALID_KINDS = {"guide", "task_doc", "repo_doc", "note", "project_context"}


class Unavailable(Exception):
    """The vector store or the embedder cannot be reached."""


# ---- indexing -------------------------------------------------------------------------------------------------

def _index(source_key: str, text: str, base_payload: dict) -> int:
    pieces = chunking.chunk_markdown(text)
    if not pieces:
        vectorstore.replace_source(source_key, [], [], [])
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


def _index_task_note(db: Session, n: TaskNote) -> int:
    task = db.get(Task, n.task_id)
    if task is None:
        return 0
    kind_label = (n.kind or "note").capitalize()
    body = "## {}\n\n{}".format(kind_label, (n.content or "").strip())
    return _index("note:{}".format(n.id), body, {
        "kind": "note",
        "project_id": task.project_id,
        "task_id": n.task_id,
        "note_id": n.id,
        "title": "{} · {}".format(task.title, kind_label),
    })


def _index_project_context(project: Project) -> int:
    content = (project.context_md or "").strip()
    source_key = "context:{}".format(project.id)
    if not content:
        vectorstore.delete_where(source_key=source_key)
        return 0
    return _index(source_key, content, {
        "kind": "project_context",
        "project_id": project.id,
        "title": "{} · Project context".format(project.name),
    })


def _safe(fn, *args):
    """Indexing is best effort: a down Qdrant must never block saving a guide, note, context, or task document."""
    try:
        return fn(*args)
    except Exception as e:  # noqa: BLE001
        log.warning("knowledge indexing skipped: %s", e)
        return 0


def on_task_doc_written(db: Session, doc: TaskDoc) -> None:
    _safe(_index_task_doc, db, doc)


def on_task_doc_deleted(task_id: int, name: str) -> None:
    _safe(lambda: vectorstore.delete_where(source_key="task:{}:{}".format(task_id, name)))


def on_task_note_written(db: Session, note: TaskNote) -> None:
    _safe(_index_task_note, db, note)


def on_task_note_deleted(note_id: int) -> None:
    _safe(lambda: vectorstore.delete_where(source_key="note:{}".format(note_id)))


def on_project_context_written(project: Project) -> None:
    _safe(_index_project_context, project)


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


def repo_index_status(db: Session, project_id: int) -> list:
    try:
        return repo_indexer.repo_index_status(db, project_id)
    except NotFound:
        raise
    except Exception as e:  # noqa: BLE001
        raise Unavailable(str(e))


def read_repo_doc(db: Session, project_id: int, repo_name: str, file_path: str) -> dict:
    return repo_indexer.read_repo_doc(db, project_id, repo_name, file_path)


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
    if project_id is not None and db.get(Project, project_id) is None:
        raise NotFound("Project {} not found.".format(project_id))
    _check_size(content)
    g = KnowledgeDoc(title=title.strip(), content=content, project_id=project_id)
    db.add(g)
    db.commit()
    _safe(_index_guide, g)
    return g


def update_guide(
    db: Session,
    guide_id: int,
    title: Optional[str],
    content: Optional[str],
    project_id: Optional[int] = None,
    update_scope: bool = False,
) -> KnowledgeDoc:
    g = get_guide(db, guide_id)
    if title is not None:
        g.title = title.strip()
    if content is not None:
        _check_size(content)
        g.content = content
    if update_scope:
        if project_id is not None and db.get(Project, project_id) is None:
            raise NotFound("Project {} not found.".format(project_id))
        g.project_id = project_id
    db.commit()
    _safe(_index_guide, g)
    return g


def delete_guide(db: Session, guide_id: int) -> None:
    g = get_guide(db, guide_id)
    db.delete(g)
    db.commit()
    _safe(lambda: vectorstore.delete_where(source_key="guide:{}".format(guide_id)))


# ---- search / admin -------------------------------------------------------------------------------------------

def parse_kinds(kind_param: Optional[str]) -> Optional[List[str]]:
    if not kind_param:
        return None
    parts = [k.strip().lower() for k in kind_param.split(",") if k.strip()]
    invalid = [k for k in parts if k not in VALID_KINDS]
    if invalid:
        raise Conflict("Invalid knowledge kind(s): {}. Expected: {}.".format(
            ", ".join(invalid), ", ".join(sorted(VALID_KINDS))))
    return parts or None


def search(
    query: str,
    project_id: Optional[int],
    limit: int = 5,
    kinds: Optional[List[str]] = None,
    project_only: bool = False,
    max_per_source: int = 1,
) -> List[Hit]:
    try:
        emb = embedder.get_embedder()
        sparse = emb.embed_sparse_query(query) if settings.hybrid_search else None
        min_dense = settings.search_min_dense_score if settings.embedder != "hash" else 0.0
        points = vectorstore.search(
            emb.embed_query(query),
            sparse,
            project_id,
            limit,
            kinds=kinds,
            project_only=project_only,
            max_per_source=max_per_source,
            min_dense_score=min_dense,
        )
    except Exception as e:  # noqa: BLE001
        raise Unavailable(str(e))
    hits = []
    for p in points:
        pl = p.payload or {}
        hits.append(Hit(
            score=round(float(p.score), 4),
            confidence=pl.get("_confidence"),
            kind=pl.get("kind", ""),
            title=pl.get("title", ""),
            heading=pl.get("heading", ""),
            text=pl.get("text", ""),
            project_id=pl.get("project_id") or None,
            task_id=pl.get("task_id"),
            doc_name=pl.get("doc_name"),
            guide_id=pl.get("guide_id"),
            note_id=pl.get("note_id"),
            repo_name=pl.get("repo_name"),
            file_path=pl.get("file_path"),
        ))
    return hits


def status() -> dict:
    name = "hash" if settings.embedder == "hash" else settings.embedding_model
    try:
        return {"ok": True, "embedder": name, "points": vectorstore.count(), "by_kind": vectorstore.stats_by_kind()}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "embedder": name, "points": 0, "by_kind": {}, "error": str(e)}


def reindex(db: Session) -> dict:
    """Rebuild the whole collection from the database (guides, task docs, journal notes, contexts) and project repos."""
    try:
        emb = embedder.get_embedder()
        vectorstore.ensure_collection(emb.dim, recreate=True)
        guides = list(db.scalars(select(KnowledgeDoc)))
        docs = list(db.scalars(select(TaskDoc)))
        notes = list(db.scalars(select(TaskNote)))
        projects = list(db.scalars(select(Project)))
        chunks = (
            sum(_index_guide(g) for g in guides)
            + sum(_index_task_doc(db, d) for d in docs)
            + sum(_index_task_note(db, n) for n in notes)
        )
        contexts = 0
        repo_files = 0
        for p in projects:
            ctx_chunks = _index_project_context(p)
            if ctx_chunks:
                contexts += 1
                chunks += ctx_chunks
            res = repo_indexer.index_project_repos(db, p.id)
            repo_files += res["files"]
            chunks += res["chunks"]
    except Exception as e:  # noqa: BLE001
        raise Unavailable(str(e))
    return {
        "guides": len(guides),
        "task_docs": len(docs),
        "repo_files": repo_files,
        "notes": len(notes),
        "contexts": contexts,
        "chunks": chunks,
    }


def project_of_task(db: Session, task_id: int) -> int:
    task = db.get(Task, task_id)
    if not task:
        raise NotFound("Task {} not found.".format(task_id))
    return task.project_id


def seed_builtin_guides(db: Session, index: bool = True) -> dict:
    """Idempotently insert missing built-in global guides without overwriting user edits."""
    existing = {
        (t or "").strip().lower()
        for t in db.scalars(select(KnowledgeDoc.title).where(KnowledgeDoc.project_id.is_(None)))
    }
    created_docs: List[KnowledgeDoc] = []
    skipped = 0
    for title, content in seed_guides.BUILTIN_GUIDES:
        clean_title = title.strip()
        if clean_title.lower() in existing:
            skipped += 1
            continue
        doc = KnowledgeDoc(title=clean_title, content=content.strip() + "\n", project_id=None)
        db.add(doc)
        created_docs.append(doc)
        existing.add(clean_title.lower())
    if created_docs:
        db.commit()
        if index:
            for doc in created_docs:
                _safe(_index_guide, doc)
    return {
        "created": [d.title for d in created_docs],
        "skipped": skipped,
        "total_builtin": len(seed_guides.BUILTIN_GUIDES),
    }
