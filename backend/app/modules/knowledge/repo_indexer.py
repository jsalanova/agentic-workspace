"""Index repository documentation (README, PRODUCT, DESIGN, AGENTS/CLAUDE, ADRs, docs/) and a multi-language module/API map into Qdrant."""
import json
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.kanban.models import Project, Task, TaskRepo
from app.modules.kanban.service import Conflict, NotFound
from app.modules.knowledge import chunking, embedder, vectorstore
from app.modules.repos.models import Repo

IGNORE_DIRS = {
    ".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build",
    ".next", ".nuxt", "target", ".aw-worktrees", ".mypy_cache", ".pytest_cache",
    "coverage", ".tox", "vendor", ".gradle", ".idea", "out",
}
ROOT_DOC_NAMES = {
    "readme.md", "product.md", "design.md", "upgrading.md", "agents.md", "claude.md",
    "architecture.md", "contributing.md", "roadmap.md", "project_context.md",
    "security.md", "changelog.md", "skill.md", "development.md", "deployment.md", "testing.md",
}
DOC_DIRS = {"docs", "doc", "adr", "adrs", "architecture", "rfcs"}
MAX_DOC_FILES = 100
MAX_DOC_BYTES = 160 * 1024
MAX_SOURCE_FILES = 220
MAX_SOURCE_BYTES = 128 * 1024

_PY_SYMBOL = re.compile(r"^(?:async\s+)?(?:def|class)\s+([A-Za-z_][A-Za-z0-9_]*)", re.M)
_PY_PREFIX = re.compile(r"APIRouter\([^)]*prefix\s*=\s*[\"']([^\"']+)[\"']", re.S)
_PY_ROUTE = re.compile(r"@router\.(get|post|put|patch|delete)\(\s*[\"']([^\"']+)[\"']", re.I)
_PY_DOCSTRING = re.compile(r'^\s*(?:"""([^"]{8,180})"""|\'\'\'([^\']{8,180})\'\'\')')
_JS_EXPORT = re.compile(r"^export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|type|interface)\s+([A-Za-z_$][A-Za-z0-9_$]*)", re.M)
_KT_SYMBOL = re.compile(r"^\s*(?:(?:public|internal|data|sealed|enum|abstract|open|suspend|inline)\s+)*(?:class|interface|object|fun)\s+([A-Za-z_][A-Za-z0-9_]*)", re.M)
_GO_SYMBOL = re.compile(r"^(?:func\s+(?:\([^)]+\)\s*)?([A-Z][A-Za-z0-9_]*)|type\s+([A-Z][A-Za-z0-9_]*)\s+(?:struct|interface))", re.M)
_RS_SYMBOL = re.compile(r"^pub(?:\([^)]+\))?\s+(?:async\s+)?(?:fn|struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)", re.M)
_SH_FUNC = re.compile(r"^(?:function\s+)?([a-zA-Z_][a-zA-Z0-9_-]*)\s*\(\)\s*\{", re.M)
_SQL_TABLE = re.compile(r"CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+[`\"']?([A-Za-z_][A-Za-z0-9_]*)", re.I)
_QML_ROOT = re.compile(r"^([A-Z][A-Za-z0-9_.]*)\s*\{", re.M)

SOURCE_EXTS = {".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".kt", ".java", ".go", ".rs", ".sh", ".qml", ".sql"}


def _git_head_sha(repo_root: Path) -> Optional[str]:
    try:
        res = subprocess.run(
            ["git", "-C", str(repo_root), "rev-parse", "--short", "HEAD"],
            capture_output=True, text=True, timeout=3, check=False,
        )
        return res.stdout.strip() or None if res.returncode == 0 else None
    except Exception:
        return None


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
            if not (in_root and low in ROOT_DOC_NAMES) and not in_doc_dir and low not in ("readme.md", "agents.md", "claude.md", "skill.md"):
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


def _join_route(prefix: str, path: str) -> str:
    if not prefix:
        return path
    return prefix.rstrip("/") + "/" + path.lstrip("/") if path != "/" else prefix


def _build_module_map(repo_name: str, repo_root: Path) -> str:
    """Generate a compact multi-language architectural & symbol map of a repository for semantic search."""
    if not repo_root.is_dir():
        return ""
    top_dirs = sorted(p.name for p in repo_root.iterdir() if p.is_dir() and p.name not in IGNORE_DIRS and not p.name.startswith("."))
    manifests: List[str] = []
    for m in ("package.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod",
              "build.gradle", "build.gradle.kts", "settings.gradle.kts", "pubspec.yaml",
              "flake.nix", "Dockerfile", "docker-compose.yml", "Makefile"):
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
            if ext not in SOURCE_EXTS:
                continue
            full = Path(root) / fname
            if full.is_symlink():
                continue
            try:
                if full.stat().st_size > MAX_SOURCE_BYTES:
                    continue
                text = full.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            scanned += 1
            rel = full.relative_to(repo_root).as_posix()
            if ext == ".py":
                pm = _PY_PREFIX.search(text)
                prefix = pm.group(1) if pm else ""
                for method, path in _PY_ROUTE.findall(text):
                    routes.append("{} {} ({})".format(method.upper(), _join_route(prefix, path), rel))
                syms = [s for s in _PY_SYMBOL.findall(text) if not s.startswith("_")][:10]
                dm = _PY_DOCSTRING.match(text)
                doc = ((dm.group(1) or dm.group(2)).strip().splitlines()[0][:100]) if dm else ""
                if syms or doc:
                    desc = ", ".join(syms)
                    modules.append("- `{}`: {}{}".format(rel, desc, f" — {doc}" if doc else ""))
            elif ext in (".js", ".jsx", ".ts", ".tsx", ".mjs"):
                syms = _JS_EXPORT.findall(text)[:10]
                if syms:
                    modules.append("- `{}`: {}".format(rel, ", ".join(syms)))
            elif ext in (".kt", ".java"):
                syms = list(dict.fromkeys(_KT_SYMBOL.findall(text)))[:10]
                if syms:
                    modules.append("- `{}`: {}".format(rel, ", ".join(syms)))
            elif ext == ".go":
                syms = [a or b for a, b in _GO_SYMBOL.findall(text) if a or b][:10]
                if syms:
                    modules.append("- `{}`: {}".format(rel, ", ".join(syms)))
            elif ext == ".rs":
                syms = _RS_SYMBOL.findall(text)[:10]
                if syms:
                    modules.append("- `{}`: {}".format(rel, ", ".join(syms)))
            elif ext == ".sh":
                syms = _SH_FUNC.findall(text)[:10]
                if syms:
                    modules.append("- `{}`: {}".format(rel, ", ".join(syms)))
            elif ext == ".qml":
                roots = _QML_ROOT.findall(text)[:4]
                if roots:
                    modules.append("- `{}`: QML {}".format(rel, ", ".join(roots)))
            elif ext == ".sql":
                tables = _SQL_TABLE.findall(text)[:10]
                if tables:
                    modules.append("- `{}`: tables {}".format(rel, ", ".join(tables)))
        if scanned >= MAX_SOURCE_FILES:
            break

    lines = ["# {} — Repository Architecture & Module Map".format(repo_name)]
    if top_dirs:
        lines += ["", "## Top-level directories", ", ".join("`{}/`".format(d) for d in top_dirs[:30])]
    if manifests:
        lines += ["", "## Manifests & stack", "\n".join("- {}".format(m) for m in manifests)]
    if routes:
        lines += ["", "## HTTP API routes", "\n".join("- `{}`".format(r) for r in routes[:120])]
    if modules:
        lines += ["", "## Key source modules", "\n".join(modules[:120])]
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

    indexed_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    indexed_sha = _git_head_sha(repo_root)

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
            "indexed_at": indexed_at,
            "indexed_sha": indexed_sha,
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


def repo_index_status(db: Session, project_id: int) -> List[dict]:
    project = db.get(Project, project_id)
    if not project:
        raise NotFound("Project {} not found.".format(project_id))
    summary = vectorstore.repo_index_summary(project_id)
    out: List[dict] = []
    for repo in project_repos(db, project):
        info = summary.get(repo.id) or {}
        head = _git_head_sha(Path(repo.path))
        indexed_sha = info.get("indexed_sha")
        chunks = info.get("chunks", 0)
        stale = (chunks == 0) or (bool(head) and bool(indexed_sha) and head != indexed_sha)
        out.append({
            "repo_id": repo.id,
            "repo_name": repo.name,
            "files": info.get("files", 0),
            "file_paths": info.get("file_paths", []),
            "chunks": chunks,
            "indexed_at": info.get("indexed_at"),
            "indexed_sha": indexed_sha,
            "head_sha": head,
            "stale": stale,
        })
    return out


def read_repo_doc(db: Session, project_id: int, repo_name: str, file_path: str) -> dict:
    """Safely read a full indexed repository Markdown doc or regenerate `__module_map__.md`."""
    project = db.get(Project, project_id)
    if not project:
        raise NotFound("Project {} not found.".format(project_id))
    repo = next((r for r in project_repos(db, project) if r.name == repo_name), None)
    if not repo:
        raise NotFound("Repository '{}' is not attached to project {}.".format(repo_name, project_id))
    repo_root = Path(repo.path).resolve()
    if file_path == "__module_map__.md":
        content = _build_module_map(repo.name, repo_root)
        if not content:
            raise NotFound("Module map unavailable for '{}'.".format(repo.name))
        return {
            "repo_name": repo.name,
            "file_path": file_path,
            "title": "{} / Architecture & Module Map".format(repo.name),
            "content": content,
        }
    if not file_path.lower().endswith(".md") or ".." in Path(file_path).parts:
        raise Conflict("Only repository Markdown files inside the repo root can be read.")
    target = (repo_root / file_path).resolve()
    try:
        target.relative_to(repo_root)
    except ValueError:
        raise Conflict("Invalid repository file path.")
    if not target.is_file() or target.is_symlink():
        raise NotFound("File '{}' not found in '{}'.".format(file_path, repo.name))
    if target.stat().st_size > MAX_DOC_BYTES:
        raise Conflict("File '{}' exceeds {} KB limit.".format(file_path, MAX_DOC_BYTES // 1024))
    return {
        "repo_name": repo.name,
        "file_path": file_path,
        "title": "{} / {}".format(repo.name, file_path),
        "content": target.read_text(encoding="utf-8", errors="replace"),
    }
