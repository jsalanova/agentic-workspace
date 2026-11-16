from datetime import datetime
from typing import Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field


class SkillOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str
    source: str
    file_count: int
    created_at: datetime
    updated_at: datetime


class SkillDetail(SkillOut):
    body: str = Field(..., description="Content of SKILL.md without the frontmatter.")
    file_paths: List[str] = Field(..., description="Reference files; read one with GET /api/skills/{name}/files/{path}.")


class SkillFileOut(BaseModel):
    path: str
    content: str


class SkillCreate(BaseModel):
    name: str = Field(..., description="Lowercase slug: letters, digits, '-' or '_' (max 64).")
    description: str = ""
    body: str = Field(..., min_length=1, description="SKILL.md content without the frontmatter.")
    files: Dict[str, str] = Field(default_factory=dict, description="Reference files: relative path -> text content.")


class SkillImport(BaseModel):
    url: str = Field(..., description="https URL of a git repo containing one or more SKILL.md folders.")
    path: Optional[str] = Field(None, description="Only import skills under this subfolder of the repo.")


class SkillImportOut(BaseModel):
    imported: List[SkillOut]


class ProjectSkillOut(BaseModel):
    skill: SkillOut
    enabled: bool


class EnabledBody(BaseModel):
    enabled: bool


class SkillIds(BaseModel):
    skill_ids: List[int] = Field(default_factory=list)


class AssignedSkills(BaseModel):
    assigned: List[SkillOut] = Field(..., description="Skills set directly on this task/subtask.")
    effective: List[SkillOut] = Field(
        ..., description="Skills the agent must apply: assigned (a subtask's own, else its task's) and enabled in the project."
    )
    inherited: bool = Field(..., description="True when a subtask has none of its own and uses the task's.")
