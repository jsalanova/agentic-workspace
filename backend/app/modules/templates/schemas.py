from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class TemplateIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    description: str = ""
    kind: Literal["task", "initiative"] = "task"
    body: str = Field(..., min_length=1, description="Markdown with the sections the planner must fill in.")


class TemplateOut(TemplateIn):
    model_config = ConfigDict(from_attributes=True)

    @field_validator("kind", mode="before")
    @classmethod
    def _legacy_kind(cls, v):
        return v or "task"  # rows created before the column existed

    id: int
    created_at: datetime
    updated_at: datetime
