from datetime import date, datetime
from typing import List, Optional

from sqlalchemy import Date, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

STAGES = ["IDEA", "PREP", "DISCOVERY", "PLAN", "SHIP", "TUNE", "DONE"]


class Initiative(Base):
    """A big piece of work (features, spikes...) that groups epics; mirrors the Jira initiative."""

    __tablename__ = "initiatives"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200), unique=True)
    summary: Mapped[str] = mapped_column(Text, default="")
    stage: Mapped[str] = mapped_column(String(20), default="IDEA")
    ticket: Mapped[str] = mapped_column(String(60), default="")  # Jira key, e.g. PROD-1495
    start_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    target_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    progress_override: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)  # NULL = computed from tasks
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())

    epics: Mapped[List["Epic"]] = relationship(
        back_populates="initiative", cascade="all, delete-orphan", order_by="Epic.id"
    )
    sections: Mapped[List["InitiativeSection"]] = relationship(
        cascade="all, delete-orphan", order_by="InitiativeSection.position, InitiativeSection.id"
    )
    features: Mapped[List["InitiativeFeature"]] = relationship(
        cascade="all, delete-orphan", order_by="InitiativeFeature.position, InitiativeFeature.id"
    )
    sources: Mapped[List["InitiativeSource"]] = relationship(
        cascade="all, delete-orphan", order_by="InitiativeSource.id"
    )


class Epic(Base):
    """Groups tasks (possibly of several projects) inside an initiative."""

    __tablename__ = "epics"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    initiative_id: Mapped[int] = mapped_column(ForeignKey("initiatives.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    start_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    target_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())

    initiative: Mapped[Initiative] = relationship(back_populates="epics")


class InitiativeSection(Base):
    """One section of the initiative's overview document; `content` is the approved Markdown."""

    __tablename__ = "initiative_sections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    initiative_id: Mapped[int] = mapped_column(ForeignKey("initiatives.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    title: Mapped[str] = mapped_column(String(200))
    hint: Mapped[str] = mapped_column(Text, default="")  # guidance on what the section should contain
    content: Mapped[str] = mapped_column(Text, default="")
    updated_by: Mapped[str] = mapped_column(String(20), default="human")
    draft: Mapped[Optional[str]] = mapped_column(Text, nullable=True)  # proposed content awaiting approval
    draft_by: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    draft_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())


class SectionVersion(Base):
    """A previous content of a section, kept when it is replaced."""

    __tablename__ = "initiative_section_versions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    section_id: Mapped[int] = mapped_column(ForeignKey("initiative_sections.id", ondelete="CASCADE"), index=True)
    content: Mapped[str] = mapped_column(Text)
    author: Mapped[str] = mapped_column(String(20), default="human")  # who wrote this content
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())  # when it was replaced


class InitiativeSource(Base):
    """A document the human brought (Jira export, notes, PDF text) for the agent to turn into section drafts."""

    __tablename__ = "initiative_sources"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    initiative_id: Mapped[int] = mapped_column(ForeignKey("initiatives.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


FEATURE_STATUSES = ["PROPOSED", "ACCEPTED", "DEFERRED", "REJECTED"]


class InitiativeFeature(Base):
    """A candidate feature of the initiative (e.g. proposed by the PAL); accepting it creates its epic."""

    __tablename__ = "initiative_features"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    initiative_id: Mapped[int] = mapped_column(ForeignKey("initiatives.id", ondelete="CASCADE"), index=True)
    source_id: Mapped[Optional[int]] = mapped_column(ForeignKey("initiative_sources.id", ondelete="SET NULL"), nullable=True)
    epic_id: Mapped[Optional[int]] = mapped_column(ForeignKey("epics.id", ondelete="SET NULL"), nullable=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    value: Mapped[str] = mapped_column(Text, default="")  # why it matters
    criteria: Mapped[str] = mapped_column(Text, default="")  # acceptance criteria / success measure
    questions: Mapped[str] = mapped_column(Text, default="")  # open questions
    status: Mapped[str] = mapped_column(String(20), default="PROPOSED")
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())
