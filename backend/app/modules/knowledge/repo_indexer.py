"""Index repository documentation (README, AGENTS/CLAUDE, ADRs, docs/) and a generated module/API map into Qdrant."""
import json
import os
import re
from pathlib import Path
from typing import Dict, List, Tuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.kanban.models import Project, Task, TaskRepo
from app.modules.kanban.service import NotFound
from app.modules.knowledge import chunking, embedder, vectorstore
from app.modules.repos.models import Repo

IGNORE_DIRS = {
    ".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build",
    ".next", ".nuxt", "target", ".aw-worktrees", ".mypy_cache", ".pytest_cache",
    "coverage", ".tox", "vendor",
}
ROOT_DOC_NAMES = {
    "readme.md", "agents.md", "claude.md", "architecture.md", "contributing.md",
    "roadmap.md", "project_context.md", "design.md", "security.md", "changelog.md",
}
DOC_DIRS = {"docs", "doc", "adr", "adrs", "architecture", "rfcs"}
MAX_DOC_FILES = 60
MAX_DOC_BYTES = 128 * 1024
MAX_SOURCE_FILES = 90

_PY_SYMBOL = re.compile(r"^(?:async\s+)?(?:def|class)\s+([A-Za-z_][A-Za-z0-9_]*)", re.M)
_PY_ROUTE = re.compile(r"@router\.(get|post|put|patch|delete)\(\s*[\"']([^\"']+)[\"']", re.I)
_JS_EXPORT = re.compile(r"^export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const)\s+([A-Za-z_$][A-Za-z0-9_$]*)", re.M)


def _discover_repo_docs(repo_root: Path) -> List[Tuple[str, str]]:
    """Collect high-signal Markdown docs & ADRs from the repository."""
    found: List[Tuple[str, str]] = []
    if not repo_root.is_dir():
        return found

    for root, dirs, files in os.walk(repo_root):
        dirs[:] = sorted(d for d in dirs if d not in IGNORE_DIRS and not d.startswith("."))
        rel_dir = Path(root).relative_to(repo_root)
        in_root = rel_dir == Path(".")
        in_doc_dir = bool(rel_dir.parts and rel_dir.parts[0].lower() in DOC_DIRS)

        for fname in sorted(files):
            if len(found) >= MAX_DOC_FILES:
                return found
            low = fname.lower()
            if not low.endswith(".md"):
                continue
            if not (in_root and low in ROOT_DOC_NAMES) and not in_doc_dir and low not in ("readme.md", "agents.md", "claude.md"):
                continue
            full = Path(root) / fname
            if full.is_symlink():
                continue
            try:
                if full.stat().st_size > MAX_DOC_BYTES:
                    continue
                text = full.read_text(encoding="utf-8", errors="replace").strip()
            except OSError:
                continue
            if text:
                rel = full.relative_to(repo_root).as_posix()
                found.append((rel, text))
    return found


def _build_module_map(repo_name: str, repo_root: Path) -> str:
    """Generate a compact architectural & symbol map of a repository for semantic search."""
    if not repo_root.is_dir():
        return ""
    top_dirs = sorted(p.name for p in repo_root.iterdir() if p.is_dir() and p.name not in IGNORE_DIRS and not p.name.startswith("."))
    manifests: List[str] = []
    for m in ("package.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "docker-compose.yml"):
        p = repo_root / m
        if p.is_file():
            manifests.append(m)
            if m == "package.json":
                try:
                    pkg = json.loads(p.read_text(encoding="utf-8", errors="replace"))
                    deps = sorted((pkg.get("dependencies") or {}).keys())[:15]
                    if deps:
                        manifests[-1] += " (deps: {})".format(", ".join(deps))
                except Exception:
                    pass

    routes: List[str] = []
    modules: List[str] = []
    scanned = 0
    for root, dirs, files in os.walk(repo_root):
        dirs[:] = sorted(d for d in dirs if d not in IGNORE_DIRS and not d.startswith("."))
        for fname in sorted(files):
            if scanned >= MAX_SOURCE_FILES:
                break
            ext = Path(fname).suffix.lower()
            if ext not in (".py", ".js", ".jsx", ".ts", ".tsx"):
                continue
            full = Path(root) / fname
            if full.is_symlink():
                continue
            try:
                if full.stat().st_size > 64 * 1024:
                    continue
                text = full.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            scanned += 1
            rel = full.relative_to(repo_root).as_posix()
            if ext == ".py":
                for method, path in _PY_ROUTE.findall(text):
                    routes.append("{} {} ({})".format(method.upper(), path, rel))
                syms = [s for s in _PY_SYMBOL.findall(text) if not s.startswith("_")][:8]
                if syms:
                    modules.append("- `{}`: {}".format(rel, ", ".join(syms)))
            else:
                syms = _JS_EXPORT.findall(text)[:8]
                if syms:
                    modules.append("- `{}`: {}".format(rel, ", ".join(syms)))
        if scanned >= MAX_SOURCE_FILES:
            break

    lines = ["# {} — Repository Architecture & Module Map".format(repo_name)]
    if top_dirs:
        lines += ["", "## Top-level directories", ", ".join("`{}/`".format(d) for d in top_dirs[:25])]
    if manifests:
        lines += ["", "## Manifests & stack", "\n".join("- {}".format(m) for m in manifests)]
    if routes:
        lines += ["", "## HTTP API routes", "\n".join("- `{}`".format(r) for r in routes[:80])]
    if modules:
        lines += ["", "## Key source modules", "\n".join(modules[:60])]
    return "\n".join(lines).strip() if len(lines) > 1 else ""


def index_repo_for_project(project_id: int, repo: Repo) -> Tuple[int, int]:
    """Index docs, ADRs and module map of `repo` under `project_id`. Returns (files_indexed, chunks_indexed)."""
    repo_root = Path(repo.path)
    if not repo_root.is_dir():
        return 0, 0
    emb = embedder.get_embedder()
    vectorstore.ensure_collection(emb.dim)
    # Remove any previous chunks for this (project, repo) so deleted files never linger.
    vectorstore.delete_where(project_id=project_id, repo_id=repo.id)

    docs = _discover_repo_docs(repo_root)
    mod_map = _build_module_map(repo.name, repo_root)
    if mod_map:
        docs.append(("__module_map__.md", mod_map))

    total_chunks = 0
    for rel_path, content in docs:
        pieces = chunking.chunk_markdown(content)
        if not pieces:
            continue
        source_key = "repo:{}:{}:{}".format(project_id, repo.id, rel_path)
        title = "{} / {}".format(repo.name, "Architecture & Module Map" if rel_path == "__module_map__.md" else rel_path)
        base_payload = {
            "kind": "repo_doc",
            "project_id": project_id,
            "repo_id": repo.id,
            "repo_name": repo.name,
            "file_path": rel_path,
            "title": title,
        }
        texts = ["{}\n{}".format(" — ".join(x for x in (title, h) if x), t) for h, t in pieces]
        vectorstore.replace_source(
            source_key,
            [{**base_payload, "heading": h, "text": t} for h, t in pieces],
            emb.embed(texts),
            emb.embed_sparse(texts),
        )
        total_chunks += len(pieces)
    return len(docs), total_chunks


def project_repos(db: Session, project: Project) -> List[Repo]:
    seen = {project.repo_id: project.repo}
    extra_ids = list(db.scalars(
        select(TaskRepo.repo_id).join(Task, Task.id == TaskRepo.task_id).where(Task.project_id == project.id).distinct()
    ))
    for rid in extra_ids:
        if rid not in seen:
            r = db.get(Repo, rid)
            if r:
                seen[rid] = r
    return list(seen.values())


def index_project_repos(db: Session, project_id: int) -> Dict[str, int]:
    project = db.get(Project, project_id)
    if not project:
        raise NotFound("Project {} not found.".format(project_id))
    repos = project_repos(db, project)
    files_total = 0
    chunks_total = 0
    for repo in repos:
        f, c = index_repo_for_project(project.id, repo)
        files_total += f
        chunks_total += c
    return {"repos": len(repos), "files": files_total, "chunks": chunks_total}
