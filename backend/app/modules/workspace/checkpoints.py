"""Sparse worktree copies relative to a fixed Git index. Never write Git state."""
import base64
import difflib
import hashlib
import json
import os
import stat
import subprocess
import tempfile
import zlib
from contextlib import ExitStack, contextmanager
from pathlib import Path
from types import SimpleNamespace

from sqlalchemy import select

from app.core.config import settings
from app.modules.kanban.service import Conflict, NotFound, task_repos
from app.modules.workspace import git, service
from app.modules.workspace.models import Checkpoint

MAX_BYTES = 32 * 1024 * 1024
MAX_FILES = 2000


@contextmanager
def _locked(db, task):
    repos = task_repos(db, task)
    branches = service._branches(db, task)
    roots = {}
    targets = []
    for repo in repos:
        service._ensure_dir(repo)
        roots[git.find_root(repo.path)] = service.repo_lock(repo)
        wpath = service.working_path(repo, branches.get(repo.id))
        targets.append(SimpleNamespace(id=repo.id, name=repo.name, path=wpath))
    with ExitStack() as stack:
        for root in sorted(roots):
            stack.enter_context(roots[root])
        try:
            yield targets
        except (OSError, subprocess.SubprocessError, git.GitError) as exc:
            raise Conflict(f"Checkpoint operation failed: {exc}") from exc


def _git(repo, *args):
    # Preserve binary contents and NUL-delimited filenames without runner tail truncation.
    result = subprocess.run(["git", "--no-optional-locks", "-c", "safe.directory=*", "--literal-pathspecs", *args],
                            cwd=repo.path, capture_output=True, timeout=settings.command_timeout)
    if result.returncode:
        raise Conflict(result.stderr.decode(errors="replace").strip() or "Cannot read Git state.")
    return result.stdout


def _head(repo):
    """Return the current HEAD commit hash, or '' on an unborn repository (valid .git with no commits yet)."""
    cmd = ["git", "--no-optional-locks", "-c", "safe.directory=*", "--literal-pathspecs"]
    result = subprocess.run([*cmd, "rev-parse", "--verify", "--quiet", "HEAD"],
                            cwd=repo.path, capture_output=True, timeout=settings.command_timeout)
    if result.returncode == 0:
        return result.stdout.decode().strip()
    # Verify HEAD is a valid unborn symbolic ref rather than a broken repo.
    sym = subprocess.run([*cmd, "symbolic-ref", "--quiet", "HEAD"],
                         cwd=repo.path, capture_output=True, timeout=settings.command_timeout)
    if sym.returncode == 0:
        return ""
    raise Conflict(result.stderr.decode(errors="replace").strip() or "Cannot read Git HEAD.")


def _path(repo, name):
    parts = name.split("/")
    if any(part.lower() in ("", ".", "..", ".git") for part in parts):
        raise Conflict(f"Unsupported checkpoint path: {name}")
    path = Path(repo.path).resolve().joinpath(*parts)
    if path.parent.resolve() != path.parent or path.is_symlink():
        raise Conflict(f"Cannot checkpoint symlinks: {name}")
    return path


def _read(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise Conflict(f"Not a regular, independent file: {path.name}")
    if info.st_size > MAX_BYTES:
        raise Conflict(f"File exceeds the 32 MiB checkpoint limit: {path.name}")
    return [stat.S_IMODE(info.st_mode), base64.b64encode(path.read_bytes()).decode()]


def _capture(repos):
    metadata, files, seen = [], {}, set()
    size = 0
    for repo in repos:
        index = _git(repo, "ls-files", "--stage", "-z", "--", ".")
        if _git(repo, "ls-files", "-u", "-z", "--", "."):
            raise Conflict(f"Resolve merge conflicts in {repo.name} first.")
        changed = _git(repo, "diff", "--no-ext-diff", "--no-renames", "--relative", "--name-only", "-z", "--", ".")
        added = _git(repo, "ls-files", "--others", "--exclude-standard", "-z", "--", ".")
        try:
            names = sorted(set((changed + added).decode().split("\0")) - {""})
        except UnicodeDecodeError as exc:
            raise Conflict("Checkpoint filenames must be UTF-8.") from exc
        if len(seen) + len(names) > MAX_FILES:
            raise Conflict(f"More than {MAX_FILES} local changes. Narrow the task scope first.")
        local = files[str(repo.id)] = {}
        for name in names:
            path = _path(repo, name)
            if path in seen:
                raise Conflict(f"Overlapping task repositories: {name}")
            seen.add(path)
            item = local[name] = _read(path)
            size += len(item[1]) if item else 0
            if size > 4 * ((MAX_BYTES + 2) // 3):
                raise Conflict("Local changes exceed the 32 MiB checkpoint limit.")
        metadata.append({"id": repo.id, "name": repo.name, "path": str(Path(repo.path).resolve()),
                         "branch": git.current_branch(repo.path),
                         "head": _head(repo),
                         "index": hashlib.sha256(index).hexdigest(), "files": names})
    return metadata, files


def _save(db, task, state, name, description="", source="manual", agent=None):
    repos, files = state
    row = Checkpoint(task_id=task.id, name=name, description=description, source=source, agent=agent,
                     repos=repos, payload=zlib.compress(json.dumps(files).encode()))
    db.add(row)
    db.commit()
    return _summary(row)


def _summary(row):
    return {"id": row.id, "name": row.name, "description": row.description, "source": row.source,
            "agent": row.agent, "created_at": row.created_at,
            "repos": [{k: r[k] for k in ("id", "name", "branch", "head", "files")} for r in row.repos]}


def history(db, task):
    return [_summary(row) for row in db.scalars(select(Checkpoint).where(
        Checkpoint.task_id == task.id).order_by(Checkpoint.id.desc()))]


def create(db, task, body):
    with _locked(db, task) as repos:
        return _save(db, task, _capture(repos), **body.model_dump())


def _load(db, task, key):
    row = db.get(Checkpoint, key)
    if not row or row.task_id != task.id:
        raise NotFound("Checkpoint not found for this task.")
    return row.repos, json.loads(zlib.decompress(row.payload))


def _baseline(repo, name):
    entry = _git(repo, "ls-files", "--stage", "-z", "--", name)
    if not entry:
        return None
    mode, oid, _ = entry.partition(b"\t")[0].split()
    if mode not in (b"100644", b"100755") or entry.count(b"\0") != 1:
        raise Conflict(f"Unsupported index entry: {name}")
    if int(_git(repo, "cat-file", "-s", oid.decode())) > MAX_BYTES:
        raise Conflict(f"Index file exceeds 32 MiB: {name}")
    content = _git(repo, "cat-file", "blob", oid.decode())
    return [int(mode, 8) & 0o777, base64.b64encode(content).decode()]


def _plan(db, task, repos, before, after, live):
    old_meta, old_files = before
    new_meta, new_files = after
    branches = service._branches(db, task)
    if [r.id for r in repos] != [m["id"] for m in old_meta] or old_files.keys() != new_files.keys():
        raise Conflict("Task repositories changed.")
    changes, baseline_size = [], 0
    for repo, old, new in zip(repos, old_meta, new_meta):
        if any(old[k] != new[k] for k in ("id", "path", "head", "index")) or old["path"] != str(Path(repo.path).resolve()):
            raise Conflict(f"{repo.name}: the repository, HEAD or staging area changed.")
        branch = branches.get(repo.id)
        if live and old["branch"] != new["branch"] and not (
            branch and old["branch"] == branch.branch and new["branch"] == branch.base_branch
        ):
            raise Conflict(f"{repo.name}: switch back to the checkpoint branch first.")
        left, right = old_files[str(repo.id)], new_files[str(repo.id)]
        for name in sorted(left.keys() | right.keys()):
            path = _path(repo, name)
            base = _baseline(repo, name) if name not in left or name not in right else None
            baseline_size += len(base[1]) if base else 0
            if baseline_size > 4 * ((MAX_BYTES + 2) // 3):
                raise Conflict("The baseline for these changes exceeds 32 MiB.")
            current, target = left.get(name, base), right.get(name, base)
            if current == target:
                continue
            if live and _read(path) != current:
                raise Conflict(f"{name}: file changed, is ignored or uses a Git filter. Refresh the preview.")
            changes.append((repo, name, current, target))
    return changes


def _token(key, state):
    return hashlib.sha256(json.dumps([key, state], sort_keys=True).encode()).hexdigest()


def _diff(left, right, remaining):
    a, b = [base64.b64decode(item[1]) if item else b"" for item in (left, right)]
    if a == b:
        return "Mode change or empty file."
    if b"\0" in a or b"\0" in b:
        return "Binary contents differ."
    if len(a) + len(b) > remaining:
        return "Contents omitted: preview limit reached."
    lines = [s.decode(errors="replace").splitlines(keepends=True) for s in (a, b)]
    return "".join(line if line.endswith("\n") else line + "\n\\ No newline at end of file\n"
                   for line in difflib.unified_diff(*lines, fromfile="Before", tofile="After"))


def compare(db, task, key, other=None):
    with _locked(db, task) as repos:
        target = _load(db, task, key)
        current = _capture(repos) if other is None else _load(db, task, other)
        changes = _plan(db, task, repos, current, target, other is None)
        files, remaining = [], git.MAX_DIFF
        for repo, name, left, right in changes:
            diff = _diff(left, right, remaining)
            remaining -= len(diff)
            files.append({"repo": repo.name, "path": name, "diff": diff,
                          "before_mode": oct(left[0]) if left else None, "after_mode": oct(right[0]) if right else None,
                          "action": "create" if left is None else "delete" if right is None else "modify"})
        return {"files": files, "preview": _token(key, current) if other is None else None}


def _write(path, item):
    if item is None:
        path.unlink()
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        try:
            tmp.write(base64.b64decode(item[1]))
            tmp.flush()
            os.fchmod(tmp.fileno(), item[0])
            os.replace(tmp.name, path)
            git.match_owner(str(path), str(path.parent))
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def restore(db, task, key, body):
    with _locked(db, task) as repos:
        target = _load(db, task, key)
        current = _capture(repos)
        if body.preview != _token(key, current):
            raise Conflict("Workspace changed since preview. Compare again.")
        changes = _plan(db, task, repos, current, target, True)
        if not changes:
            raise Conflict("Nothing to restore.")
        backup = _save(db, task, current, f"Before restoring #{key}", source="backup")
        applied = []
        try:
            for repo, name, left, right in changes:
                path = _path(repo, name)
                if _read(path) != left:
                    raise Conflict(f"{name} changed during restore.")
                _write(path, right)
                applied.append((repo, name, left, right))
            metadata, files = _capture(repos)
            if metadata != [{**r, "files": t["files"]} for r, t in zip(current[0], target[0])] or files != target[1]:
                raise Conflict("The resulting workspace does not match the preview.")
        except (OSError, Conflict, git.GitError, subprocess.SubprocessError) as exc:
            failed = []
            for repo, name, left, right in reversed(applied):
                try:
                    path = _path(repo, name)
                    if _read(path) != right:
                        failed.append(name)
                    else:
                        _write(path, left)
                except (OSError, Conflict):
                    failed.append(name)
            detail = f"Rollback incomplete: {', '.join(failed)}" if failed else "Rolled back."
            raise Conflict(f"Restore failed: {exc}. {detail} Backup #{backup['id']}.") from exc
        return backup
