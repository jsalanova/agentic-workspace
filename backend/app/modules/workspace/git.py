"""Thin wrapper over the git CLI (argv lists only, never a shell)."""
import hashlib
import os
import re
import stat
from typing import List, Optional, Tuple

from app.core.config import settings
from app.modules.workspace.runner import RunResult, run

ALLOWED_URL = re.compile(r"^(https://|http://|ssh://|git@)")
MAX_DIFF = 200_000


class GitError(Exception):
    pass


def _git(repo: str, *args: str, limit: int = 20000, allow_difference: bool = False) -> RunResult:
    # safe.directory=* avoids "dubious ownership" errors on bind-mounted volumes.
    # --no-optional-locks: read-only calls (status/diff) must not take .git/index.lock, which would block the
    # user's own git (or leave a stale lock if the call is killed on timeout). Writes still lock as required.
    result = run(["git", "--no-optional-locks", "-c", "safe.directory=*", *args], cwd=repo, timeout=settings.command_timeout,
                 max_output=limit)
    if not result.ok and not (allow_difference and result.exit_code == 1):
        raise GitError(result.output.strip() or "git {} failed".format(args[0]))
    return result


def is_root(path: str) -> bool:
    return os.path.exists(os.path.join(path, ".git"))


def find_root(path: str) -> Optional[str]:
    """Git root containing `path` (the path itself or a parent inside the repos root). Monorepo folders resolve to the parent."""
    stop = os.path.realpath(settings.repos_root)
    cur = os.path.realpath(path)
    while cur != stop and cur != os.path.dirname(cur):
        if is_root(cur):
            return cur
        cur = os.path.dirname(cur)
    return None


def is_repo(path: str) -> bool:
    return find_root(path) is not None


def _is_root_uid() -> bool:
    return hasattr(os, "geteuid") and os.geteuid() == 0


def match_owner(path: str, ref_path: str) -> None:
    """When Docker runs as root on Linux, match ownership of newly created files/dirs to `ref_path` (the host user's repo).

    On macOS Docker Desktop (VirtioFS) or non-root containers this is a safe no-op.
    """
    if not _is_root_uid() or not os.path.exists(path) or not os.path.exists(ref_path):
        return
    try:
        st = os.stat(ref_path)
    except OSError:
        return
    uid, gid = st.st_uid, st.st_gid
    if uid == 0 and gid == 0:
        return

    def _chown_one(p: str) -> None:
        try:
            if not os.path.islink(p):
                os.chown(p, uid, gid)
        except OSError:
            pass

    if os.path.isfile(path):
        _chown_one(path)
        return
    for root, dirs, files in os.walk(path):
        _chown_one(root)
        for name in dirs:
            _chown_one(os.path.join(root, name))
        for name in files:
            _chown_one(os.path.join(root, name))


def dir_size_bytes(path: str) -> int:
    """Approximate disk usage of a worktree directory in bytes (ignores symlinks)."""
    if not path or not os.path.isdir(path):
        return 0
    total = 0
    for root, _dirs, files in os.walk(path):
        for fname in files:
            p = os.path.join(root, fname)
            try:
                if not os.path.islink(p):
                    total += os.path.getsize(p)
            except OSError:
                pass
    return total


def ensure_repo(path: str, clone_url: str = None) -> None:
    """Clone `clone_url` into path, or init an empty repo with an initial commit so a base branch exists."""
    if is_repo(path):
        if not os.path.isdir(path):
            raise GitError("Folder does not exist inside the repo: {}".format(path))
        return
    if clone_url:
        if not ALLOWED_URL.match(clone_url):
            raise GitError("clone_url must start with https://, http://, ssh:// or git@")
        parent = os.path.dirname(path)
        os.makedirs(parent, exist_ok=True)
        _git(parent, "clone", "--", clone_url, path)
        match_owner(path, settings.repos_root)
        return
    os.makedirs(path, exist_ok=True)
    _git(path, "init", "-b", "main")
    _git(path, "commit", "--allow-empty", "-m", "chore: initial commit")
    match_owner(path, settings.repos_root)


def has_head(repo: str) -> bool:
    """Return True if HEAD resolves to a commit, False on an unborn repository with no commits yet."""
    try:
        _git(repo, "rev-parse", "--verify", "--quiet", "HEAD")
        return True
    except GitError:
        return False


def current_branch(repo: str) -> str:
    try:
        return _git(repo, "rev-parse", "--abbrev-ref", "HEAD").output.strip()
    except GitError:
        # Unborn repository (git init with no commits yet): HEAD is a symbolic ref without an object.
        return _git(repo, "symbolic-ref", "--short", "HEAD").output.strip()


def is_clean(repo: str) -> bool:
    return _git(repo, "status", "--porcelain", "--", ".").output.strip() == ""


def worktree_digest(repo: str) -> str:
    """Hash HEAD and actual changed files, not the size-limited patch shown by Review."""
    if has_head(repo):
        head = _git(repo, "rev-parse", "HEAD").output.strip()
        changed = _git(repo, "diff", "--no-ext-diff", "--no-renames", "--relative", "--name-only", "-z",
                       "HEAD", "--", ".", limit=MAX_DIFF * 10).output
    else:
        head = ""
        changed = _git(repo, "ls-files", "-z", "--", ".", limit=MAX_DIFF * 10).output
    added = _git(repo, "ls-files", "--others", "--exclude-standard", "-z", "--", ".", limit=MAX_DIFF * 10).output
    digest = hashlib.sha256(head.encode())
    root = os.path.realpath(repo)
    for paths in (changed, added):
        if paths.startswith("...[truncated]...\n") or (paths and not paths.endswith("\0")):
            raise GitError("Cannot read the full list of changed files.")
    for name in sorted(set((changed + added).split("\0")) - {""}):
        if os.path.isabs(name) or ".." in name.split("/") or "\ufffd" in name:
            raise GitError("Cannot identify a changed file.")
        path = os.path.join(root, name)
        digest.update(name.encode() + b"\0")
        try:
            # A tracked directory may have been replaced by a symlink in the worktree.
            parent = os.path.dirname(path)
            if os.path.realpath(parent) != parent:
                raise GitError("Cannot fingerprint a path through a symlink.")
            mode = os.lstat(path).st_mode
        except FileNotFoundError:
            digest.update(b"deleted\0")
            continue
        digest.update(f"{mode}\0".encode())
        if stat.S_ISLNK(mode):
            digest.update(os.fsencode(os.readlink(path)) + b"\0")
        elif stat.S_ISREG(mode):
            with open(path, "rb") as stream:
                digest.update(hashlib.file_digest(stream, "sha256").digest())
        else:
            raise GitError(f"Cannot fingerprint {name}.")
    return digest.hexdigest()


def branch_exists(repo: str, name: str) -> bool:
    try:
        _git(repo, "rev-parse", "--verify", "--quiet", "refs/heads/" + name)
        return True
    except GitError:
        return False


def checkout(repo: str, name: str, create: bool = False) -> None:
    if create:
        _git(repo, "checkout", "-b", name)
    else:
        _git(repo, "checkout", name)
    try:
        gdir = _git(repo, "rev-parse", "--git-dir").output.strip()
        if not os.path.isabs(gdir):
            gdir = os.path.normpath(os.path.join(repo, gdir))
        for sub in ("HEAD", "refs", "logs", "index"):
            p = os.path.join(gdir, sub)
            if os.path.exists(p):
                match_owner(p, repo)
    except GitError:
        pass


def _relativize_worktree_gitfile(wt_root: str) -> None:
    """Rewrite `<wt_root>/.git` to a relative `gitdir:` so the worktree works identically inside Docker (/repos) and on macOS/Linux hosts."""
    dotgit = os.path.join(wt_root, ".git")
    if not os.path.isfile(dotgit):
        return
    with open(dotgit, "r", encoding="utf-8") as f:
        raw = f.read().strip()
    if not raw.startswith("gitdir:"):
        return
    target = raw.split("gitdir:", 1)[1].strip()
    if os.path.isabs(target):
        rel = os.path.relpath(target, wt_root).replace("\\", "/")
        with open(dotgit, "w", encoding="utf-8") as f:
            f.write("gitdir: {}\n".format(rel))


def worktree_add(repo_root: str, wt_root: str, branch: str, create: bool = False, start_point: Optional[str] = None) -> None:
    """Create a linked git worktree at `wt_root` for `branch`, relativize its `.git` file, and match host ownership."""
    task_dir = os.path.dirname(wt_root)
    aw_root = os.path.dirname(task_dir)
    os.makedirs(task_dir, exist_ok=True)
    if create:
        args = ["worktree", "add", "-b", branch, wt_root]
        if start_point:
            args.append(start_point)
        _git(repo_root, *args)
    else:
        _git(repo_root, "worktree", "add", wt_root, branch)
    _relativize_worktree_gitfile(wt_root)
    # Keep worktree + git metadata owned by the host user on Linux bind-mounts.
    match_owner(wt_root, repo_root)
    for d in (task_dir, aw_root):
        try:
            if _is_root_uid() and os.path.isdir(d):
                st = os.stat(repo_root)
                if st.st_uid or st.st_gid:
                    os.chown(d, st.st_uid, st.st_gid)
        except OSError:
            pass
    for sub in (".git/worktrees", ".git/refs", ".git/logs"):
        p = os.path.join(repo_root, sub)
        if os.path.exists(p):
            match_owner(p, repo_root)


def worktree_remove(repo_root: str, wt_root: str, force: bool = False) -> None:
    """Remove a linked git worktree and prune stale metadata."""
    args = ["worktree", "remove"]
    if force:
        args.append("--force")
    args.append(wt_root)
    if os.path.exists(wt_root):
        _git(repo_root, *args)
    _git(repo_root, "worktree", "prune")
    # Clean up empty parent task folder inside `.aw-worktrees`
    parent = os.path.dirname(wt_root)
    try:
        if os.path.isdir(parent) and not os.listdir(parent):
            os.rmdir(parent)
    except OSError:
        pass


def changed_files(repo: str, base: str, branch: str) -> List[str]:
    """Files touched on `branch` relative to `merge-base(base, branch)` (committed + working tree when checked out)."""
    working = current_branch(repo) == branch
    start = _git(repo, "merge-base", base, branch).output.strip()
    end = () if working else (branch,)
    names = set()
    diff_out = _git(repo, "-c", "core.quotePath=false", "diff", "--name-only", "--relative", "-z", start, *end, "--", ".",
                    limit=MAX_DIFF * 5).output
    if not diff_out.startswith("...[truncated]...\n"):
        names.update(n for n in diff_out.split("\0") if n)
    if working:
        extra = _git(repo, "ls-files", "--others", "--exclude-standard", "-z", "--", ".", limit=MAX_DIFF * 5).output
        if not extra.startswith("...[truncated]...\n"):
            names.update(n for n in extra.split("\0") if n)
    return sorted(names)


def commit_all(repo: str, message: str) -> str:
    _git(repo, "add", "-A", "--", ".")
    if _git(repo, "diff", "--cached", "--name-only", "--", ".").output.strip() == "":
        raise GitError("Nothing to commit")
    _git(repo, "commit", "-m", message, "--", ".")
    sha = _git(repo, "rev-parse", "--short", "HEAD").output.strip()
    try:
        gdir = _git(repo, "rev-parse", "--git-common-dir").output.strip()
        if not os.path.isabs(gdir):
            gdir = os.path.normpath(os.path.join(repo, gdir))
        for sub in ("objects", "refs", "logs", "index"):
            p = os.path.join(gdir, sub)
            if os.path.exists(p):
                match_owner(p, repo)
    except GitError:
        pass
    return sha


def committed_diff(repo: str, base: str, branch: str) -> Tuple[List[Tuple[str, str]], str, bool]:
    """Commits and patch of `branch` relative to its merge-base with `base`."""
    log = _git(repo, "log", "--pretty=format:%h\t%s", "{}..{}".format(base, branch), "--", ".").output
    commits = [tuple(line.split("\t", 1)) for line in log.splitlines() if "\t" in line]
    patch = _git(repo, "diff", "{}...{}".format(base, branch), "--", ".", limit=MAX_DIFF * 10).output
    truncated = len(patch) > MAX_DIFF
    return commits, patch[:MAX_DIFF], truncated


def review_patch(repo: str, base: str, branch: str) -> Tuple[str, bool, bool]:
    """Compare the merge base to the task's worktree, or its commit when checked out elsewhere."""
    working = current_branch(repo) == branch
    start = _git(repo, "merge-base", base, branch).output.strip()
    options = ("--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/")
    end = () if working else (branch,)
    patch = _git(repo, "-c", "core.quotePath=false", "diff", *options, "--relative", start, *end, "--", ".",
                 limit=MAX_DIFF * 10).output
    if patch.startswith("...[truncated]...\n"):
        # The runner keeps the tail, which may begin in the middle of a file.
        return "", working, True
    truncated = len(patch) > MAX_DIFF
    if working and not truncated:
        # Git diff skips untracked files. Never stage them or include ignored files.
        names = _git(repo, "ls-files", "--others", "--exclude-standard", "-z", "--", ".", limit=MAX_DIFF).output
        if names.startswith("...[truncated]...\n"):
            return patch, working, True
        for index, name in enumerate(names.rstrip("\0").split("\0")):
            if not name:
                continue
            if not os.path.isfile(os.path.join(repo, name)) and not os.path.islink(os.path.join(repo, name)):
                truncated = True
                continue
            if index >= 100 or len(patch) >= MAX_DIFF:
                truncated = True
                break
            extra = _git(repo, "-c", "core.quotePath=false", "diff", "--no-index", *options, "--", "/dev/null", name,
                         limit=MAX_DIFF * 10, allow_difference=True).output
            if extra.startswith("...[truncated]...\n"):
                truncated = True
                break
            patch += extra
        truncated = truncated or len(patch) > MAX_DIFF
    return patch[:MAX_DIFF], working, truncated


def review_files(patch: str) -> list:
    files = []
    for chunk in re.split(r"(?m)^diff --git ", patch)[1:]:
        header, _, body = chunk.partition("\n")
        # Renames are disabled, so even binary/mode-only patches have matching a/ and b/ names.
        path = header.removeprefix("a/").partition(" b/")[0]
        rows = []
        old = new = None
        for text in body.rstrip("\n").split("\n"):
            left = right = None
            hunk = re.match(r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@", text)
            if hunk:
                old, new = map(int, hunk.groups())
            elif old is None:
                if text.startswith(("--- a/", "+++ b/")):
                    path = text[6:].rstrip("\t")
            elif text.startswith((" ", "-", "+")):
                if text[0] != "+":
                    left, old = old, old + 1
                if text[0] != "-":
                    right, new = new, new + 1
            rows.append({"text": text, "old": left, "new": right})
        files.append({"path": path, "revision": hashlib.sha256(chunk.encode()).hexdigest(), "rows": rows})
    return files
