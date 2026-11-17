from datetime import datetime, timezone
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_serializer, field_validator

Repeat = Literal["none", "daily", "weekly", "monthly"]


def _utc_naive(v: Optional[datetime]) -> Optional[datetime]:
    if v is None:
        return None
    return v.astimezone(timezone.utc).replace(tzinfo=None) if v.tzinfo else v


class ReminderIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    notes: str = ""
    due_at: Optional[datetime] = Field(None, description="ISO date-time; send it with a timezone (e.g. `Z`).")
    repeat: Repeat = "none"
    project_id: Optional[int] = None

    @field_validator("due_at")
    @classmethod
    def _to_utc(cls, v):
        return _utc_naive(v)


class ReminderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    notes: str
    due_at: Optional[datetime]
    repeat: str
    done: bool
    notified_at: Optional[datetime]
    last_done_at: Optional[datetime] = None
    project_id: Optional[int]
    created_at: datetime

    @field_serializer("due_at", "notified_at", "created_at", "last_done_at")
    def _z(self, v):
        return v.isoformat() + "Z" if v else None
