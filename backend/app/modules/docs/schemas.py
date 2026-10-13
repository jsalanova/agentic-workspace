from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class DocOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    name: str
    size: int
    updated_by: str
    updated_at: datetime


class DocDetail(DocOut):
    content: str


class DocWrite(BaseModel):
    content: str = Field(..., description="Full markdown content of the document.")
    author: Literal["human", "agent"] = "human"
