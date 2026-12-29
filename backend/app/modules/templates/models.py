from datetime import datetime
from typing import Optional

from sqlalchemy import JSON, DateTime, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class TaskTemplate(Base):
    """Markdown structure the planner fills in with the user (e.g. the team's Jira ticket template).

    For kind 'initiative', every `## Heading` is a section of the initiative document and the text under it is its guidance."""

    __tablename__ = "task_templates"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    description: Mapped[str] = mapped_column(Text, default="")
    kind: Mapped[str] = mapped_column(String(20), default="task", server_default="task")  # 'task' | 'initiative'
    body: Mapped[str] = mapped_column(Text, default="")
    default_skills: Mapped[Optional[list]] = mapped_column(JSON, nullable=True, default=list)
    default_subtasks: Mapped[Optional[list]] = mapped_column(JSON, nullable=True, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())
