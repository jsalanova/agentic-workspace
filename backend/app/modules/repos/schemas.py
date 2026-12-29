from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class RepoCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200, description="Unique display name.")
    path: str = Field(
        ..., min_length=1, max_length=500,
        description="Folder of the repo: relative to the repos root (e.g. 'my-app') or an absolute path inside it. "
                    "If it is not a git repo yet it is initialised (or cloned when clone_url is given).",
    )
    verify_command: Optional[str] = Field(
        None, description="Shell command run in this repo to verify work (exit 0 = pass), e.g. 'pytest -q'."
    )
    clone_url: Optional[str] = Field(None, description="Clone this URL (https/ssh) if the folder is not a repo yet.")


class RepoUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    verify_command: Optional[str] = Field(None, description="Empty string clears it.")


class RepoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    path: str
    verify_command: Optional[str]
    worktree_path: Optional[str] = None
    created_at: datetime


class RepoStatus(BaseModel):
    id: int
    is_repo: bool
    current_branch: Optional[str] = None
    clean: Optional[bool] = None


class DiscoveredRepo(BaseModel):
    name: str
    path: str


class RepoList(BaseModel):
    root: str
    repos: List[RepoOut]
