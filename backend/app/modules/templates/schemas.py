from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class TemplateIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    description: str = ""
    body: str = Field(..., min_length=1, description="Markdown with the sections the planner must fill in.")


class TemplateOut(TemplateIn):
    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: datetime
    updated_at: datetime
