"""Sparse worktree copies relative to a fixed Git index. Never write Git state."""
import base64
from collections import Counter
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
SYMLINK_MODE = 0o120000  # Git's symlink mode


class CheckpointLimitExceeded(Conflict):
    """Raised when local uncommitted changes exceed safe SQLite checkpoint caps (count or bytes)."""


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


def _validate_symlink_target(repo_root: Path, path: Path, target: str, name: str) -> None:
    """Allow relative symlinks that resolve inside the repository; reject absolute or escaping links."""
    if not target or os.path.isabs(target):
        raise Conflict(f"Cannot checkpoint absolute symlink: {name}")
    resolved = (path.parent / target).resolve()
    try:
        resolved.relative_to(repo_root)
    except ValueError as exc:
        raise Conflict(f"Cannot checkpoint symlink escaping repository: {name}") from exc


def _path(repo, name):
    parts = name.split("/")
    if any(part.lower() in ("", ".", "..", ".git") for part in parts):
        raise Conflict(f"Unsupported checkpoint path: {name}")
    repo_root = Path(repo.path).resolve()
    path = repo_root.joinpath(*parts)
    if path.parent.resolve() != path.parent:
        raise Conflict(f"Cannot checkpoint through symlinked directory: {name}")
    return path


def _read(path, repo_root: Path = None, name: str = ""):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(info.st_mode):
        target = os.readlink(path)
        root = repo_root if repo_root is not None else path.parent.resolve()
        _validate_symlink_target(root, path, target, name or path.name)
        raw = target.encode("utf-8")
        if len(raw) > MAX_BYTES:
            raise CheckpointLimitExceeded(f"Symlink target exceeds checkpoint limit: {name or path.name}")
        return [SYMLINK_MODE, base64.b64encode(raw).decode()]
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise Conflict(f"Not a regular, independent file: {path.name}")
    if info.st_size > MAX_BYTES:
        mb = info.st_size / (1024 * 1024)
        raise CheckpointLimitExceeded(
            f"File exceeds the 32 MiB checkpoint limit: {name or path.name} ({mb:.1f} MiB). "
            "Commit stable assets or add them to .gitignore."
        )
    return [stat.S_IMODE(info.st_mode), base64.b64encode(path.read_bytes()).decode()]


def _summarize_top_folders(names):
    counts = Counter(n.split("/", 1)[0] + ("/" if "/" in n else "") for n in names)
    return ", ".join(f"{k} ({v})" for k, v in counts.most_common(3))


def _capture(repos):
    metadata, files, seen = [], {}, set()
    size = 0
    largest_name, largest_bytes = "", 0
    for repo in repos:
        repo_root = Path(repo.path).resolve()
        index = _git(repo, "ls-files", "--stage", "-z", "--", ".")
        if _git(repo, "ls-files", "-u", "-z", "--", "."):
            raise Conflict(f"Resolve merge conflicts in {repo.name} first.")
        changed = _git(repo, "diff", "--no-ext-diff", "--no-renames", "--relative", "--name-only", "-z", "--", ".")
        added = _git(repo, "ls-files", "--others", "--exclude-standard", "-z", "--", ".")
        try:
            names = sorted(set((changed + added).decode().split("\0")) - {""})
        except UnicodeDecodeError as exc:
            raise Conflict("Checkpoint filenames must be UTF-8.") from exc
        total_files = len(seen) + len(names)
        if total_files > MAX_FILES:
            top = _summarize_top_folders(names)
            raise CheckpointLimitExceeded(
                f"More than {MAX_FILES} local changes ({total_files} files; top: {top}). "
                "Add generated/large folders to .gitignore or commit a clean baseline."
            )
        local = files[str(repo.id)] = {}
        for name in names:
            path = _path(repo, name)
            if path in seen:
                raise Conflict(f"Overlapping task repositories: {name}")
            seen.add(path)
            item = local[name] = _read(path, repo_root=repo_root, name=name)
            b64_len = len(item[1]) if item else 0
            if b64_len > largest_bytes:
                largest_bytes, largest_name = b64_len, name
            size += b64_len
            if size > 4 * ((MAX_BYTES + 2) // 3):
                raise CheckpointLimitExceeded(
                    f"Local changes exceed the 32 MiB checkpoint limit (largest: {largest_name}). "
                    "Commit stable assets or add them to .gitignore."
                )
        metadata.append({"id": repo.id, "name": repo.name, "path": str(repo_root),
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
    if mode not in (b"100644", b"100755", b"120000") or entry.count(b"\0") != 1:
        raise Conflict(f"Unsupported index entry: {name}")
    if int(_git(repo, "cat-file", "-s", oid.decode())) > MAX_BYTES:
        raise CheckpointLimitExceeded(f"Index file exceeds 32 MiB: {name}")
    content = _git(repo, "cat-file", "blob", oid.decode())
    if mode == b"120000":
        repo_root = Path(repo.path).resolve()
        path = _path(repo, name)
        _validate_symlink_target(repo_root, path, content.decode("utf-8"), name)
        return [SYMLINK_MODE, base64.b64encode(content).decode()]
    return [int(mode, 8) & 0o777, base64.b64encode(content).decode()]


def _plan(db, task, repos, before, after, live):
    old_meta, old_files = before
    new_meta, new_files = after
    branches = service._branches(db, task)
    if [r.id for r in repos] != [m["id"] for m in old_meta] or old_files.keys() != new_files.keys():
        raise Conflict("Task repositories changed.")
    changes, baseline_size = [], 0
    for repo, old, new in zip(repos, old_meta, new_meta):
        repo_root = Path(repo.path).resolve()
        if any(old[k] != new[k] for k in ("id", "path", "head", "index")) or old["path"] != str(repo_root):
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
                raise CheckpointLimitExceeded("The baseline for these changes exceeds 32 MiB.")
            current, target = left.get(name, base), right.get(name, base)
            if current == target:
                continue
            if live and _read(path, repo_root=repo_root, name=name) != current:
                raise Conflict(f"{name}: file changed, is ignored or uses a Git filter. Refresh the preview.")
            changes.append((repo, name, current, target))
    return changes


def _token(key, state):
    return hashlib.sha256(json.dumps([key, state], sort_keys=True).encode()).hexdigest()


def _diff(left, right, remaining):
    if (left and left[0] == SYMLINK_MODE) or (right and right[0] == SYMLINK_MODE):
        def _fmt(item):
            if not item:
                return []
            raw = base64.b64decode(item[1]).decode(errors="replace")
            return [f"symlink -> {raw}\n"] if item[0] == SYMLINK_MODE else [f"(regular file, {len(raw)} bytes)\n"]
        return "".join(difflib.unified_diff(_fmt(left), _fmt(right), fromfile="Before", tofile="After"))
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
    if item[0] == SYMLINK_MODE:
        target = base64.b64decode(item[1]).decode("utf-8")
        fd, tmp = tempfile.mkstemp(dir=path.parent)
        os.close(fd)
        os.unlink(tmp)
        try:
            os.symlink(target, tmp)
            os.replace(tmp, path)
        finally:
            if os.path.lexists(tmp):
                os.unlink(tmp)
        return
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
                repo_root = Path(repo.path).resolve()
                path = _path(repo, name)
                if _read(path, repo_root=repo_root, name=name) != left:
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
                    repo_root = Path(repo.path).resolve()
                    path = _path(repo, name)
                    if _read(path, repo_root=repo_root, name=name) != right:
                        failed.append(name)
                    else:
                        _write(path, left)
                except (OSError, Conflict):
                    failed.append(name)
            detail = f"Rollback incomplete: {', '.join(failed)}" if failed else "Rolled back."
            raise Conflict(f"Restore failed: {exc}. {detail} Backup #{backup['id']}.") from exc
        return backup
