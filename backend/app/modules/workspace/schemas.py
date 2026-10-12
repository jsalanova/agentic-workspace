from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class WorkspaceConfig(BaseModel):
    repo_path: str = Field(
        ..., min_length=1, max_length=200, pattern=r"^[A-Za-z0-9._-][A-Za-z0-9._/-]*$",
        description="Folder name of the repo inside the projects directory (e.g. 'my-app'). Created if missing.",
    )
    verify_command: Optional[str] = Field(
        None,
        description=(
            "Shell command run inside the repo to verify a task (e.g. 'pytest -q && ruff check .'). "
            "Exit code 0 = pass. When set, moving a task to IN_REVIEW runs it and is rejected on failure."
        ),
    )
    clone_url: Optional[str] = Field(
        None, description="If the folder is not a git repo yet, clone this URL (https/ssh) instead of git init."
    )


class WorkspaceStatus(BaseModel):
    configured: bool
    repo_path: Optional[str] = None
    verify_command: Optional[str] = None
    is_repo: bool = False
    current_branch: Optional[str] = None
    clean: Optional[bool] = None


class BranchOut(BaseModel):
    branch: str
    base_branch: str


class CommitIn(BaseModel):
    message: str = Field(..., min_length=1, max_length=500, description="Commit message. Prefixed with '[task #id]'.")


class CommitOut(BaseModel):
    sha: str
    message: str


class CommitInfo(BaseModel):
    sha: str
    subject: str


class DiffOut(BaseModel):
    base_branch: str
    branch: str
    commits: List[CommitInfo]
    diff: str
    truncated: bool
    uncommitted_changes: bool = Field(..., description="True if the working tree has changes not yet committed.")


class CommandRunOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    project_id: int
    task_id: Optional[int]
    kind: str
    command: str
    exit_code: int
    output: str
    duration_ms: int
    created_at: datetime
