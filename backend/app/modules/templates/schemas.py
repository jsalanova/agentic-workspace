from datetime import datetime
from typing import List, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class TemplateSubtask(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    description: str = ""
    priority: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"] = "MEDIUM"


class TemplateIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    description: str = ""
    kind: Literal["task", "initiative"] = "task"
    body: str = Field(..., min_length=1, description="Markdown with the sections the planner must fill in.")
    default_skills: List[str] = Field(
        default_factory=list,
        description="Skill names automatically wired when creating a task from this template.",
    )
    default_subtasks: List[TemplateSubtask] = Field(
        default_factory=list,
        description="Starter subtasks created automatically with a task using this template.",
    )


class TemplateOut(TemplateIn):
    model_config = ConfigDict(from_attributes=True)

    @field_validator("kind", mode="before")
    @classmethod
    def _legacy_kind(cls, v):
        return v or "task"  # rows created before the column existed

    @field_validator("default_skills", "default_subtasks", mode="before")
    @classmethod
    def _legacy_lists(cls, v):
        return [] if v is None else v

    id: int
    created_at: datetime
    updated_at: datetime
