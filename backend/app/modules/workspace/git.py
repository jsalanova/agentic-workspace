"""Thin wrapper over the git CLI (argv lists only, never a shell)."""
import os
import re
from typing import List, Optional, Tuple

from app.core.config import settings
from app.modules.workspace.runner import RunResult, run

ALLOWED_URL = re.compile(r"^(https://|http://|ssh://|git@)")
MAX_DIFF = 200_000


class GitError(Exception):
    pass


def _git(repo: str, *args: str, limit: int = 20000) -> RunResult:
    # safe.directory=* avoids "dubious ownership" errors on bind-mounted volumes.
    # --no-optional-locks: read-only calls (status/diff) must not take .git/index.lock, which would block the
    # user's own git (or leave a stale lock if the call is killed on timeout). Writes still lock as required.
    result = run(["git", "--no-optional-locks", "-c", "safe.directory=*", *args], cwd=repo, timeout=settings.command_timeout,
                 max_output=limit)
    if not result.ok:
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
        return
    os.makedirs(path, exist_ok=True)
    _git(path, "init", "-b", "main")
    _git(path, "commit", "--allow-empty", "-m", "chore: initial commit")


def current_branch(repo: str) -> str:
    return _git(repo, "rev-parse", "--abbrev-ref", "HEAD").output.strip()


def is_clean(repo: str) -> bool:
    return _git(repo, "status", "--porcelain", "--", ".").output.strip() == ""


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


def commit_all(repo: str, message: str) -> str:
    _git(repo, "add", "-A", "--", ".")
    if _git(repo, "diff", "--cached", "--name-only", "--", ".").output.strip() == "":
        raise GitError("Nothing to commit")
    _git(repo, "commit", "-m", message, "--", ".")
    return _git(repo, "rev-parse", "--short", "HEAD").output.strip()


def committed_diff(repo: str, base: str, branch: str) -> Tuple[List[Tuple[str, str]], str, bool]:
    """Commits and patch of `branch` relative to its merge-base with `base`."""
    log = _git(repo, "log", "--pretty=format:%h\t%s", "{}..{}".format(base, branch), "--", ".").output
    commits = [tuple(line.split("\t", 1)) for line in log.splitlines() if "\t" in line]
    patch = _git(repo, "diff", "{}...{}".format(base, branch), "--", ".", limit=MAX_DIFF * 10).output
    truncated = len(patch) > MAX_DIFF
    return commits, patch[:MAX_DIFF], truncated
