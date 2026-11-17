from datetime import date, datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.modules.kanban.schemas import TaskOut

Stage = Literal["IDEA", "PREP", "DISCOVERY", "PLAN", "SHIP", "TUNE", "DONE"]


class InitiativeCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    summary: str = ""
    stage: Stage = "IDEA"
    ticket: str = Field("", max_length=60, description="Jira key of the initiative.")
    start_date: Optional[date] = None
    target_date: Optional[date] = None
    template_id: Optional[int] = Field(
        None, description="Initiative template that defines the document sections. Empty = the first one."
    )


class InitiativeUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    summary: Optional[str] = None
    stage: Optional[Stage] = None
    ticket: Optional[str] = Field(None, max_length=60)
    start_date: Optional[date] = None
    target_date: Optional[date] = None
    progress_override: Optional[int] = Field(None, ge=0, le=100, description="Manual progress %; null clears it.")


class EpicCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    description: str = ""
    start_date: Optional[date] = None
    target_date: Optional[date] = None


class EpicUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    start_date: Optional[date] = None
    target_date: Optional[date] = None


class Progress(BaseModel):
    total: int = Field(0, description="Tasks (not archived).")
    done: int = 0
    percent: int = 0


class EpicOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    initiative_id: int
    name: str
    description: str
    start_date: Optional[date]
    target_date: Optional[date]
    created_at: datetime
    progress: Progress = Progress()


class EpicRef(BaseModel):
    id: int
    name: str
    initiative_id: int
    initiative_name: str


class EpicDetail(EpicOut):
    tasks: List[TaskOut] = []


class InitiativeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    summary: str
    stage: str
    ticket: str
    start_date: Optional[date]
    target_date: Optional[date]
    progress_override: Optional[int]
    created_at: datetime
    updated_at: datetime
    epic_count: int = 0
    progress: Progress = Progress()
    project_ids: List[int] = []


class InitiativeDetail(InitiativeOut):
    epics: List[EpicOut] = []
    projects: List[Dict] = Field([], description="Projects with tasks in the initiative: id, name, task counts.")


class SectionIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    hint: str = ""
    content: str = ""


class SectionUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    hint: Optional[str] = None
    content: Optional[str] = None
    author: Literal["human", "agent"] = "human"


class SectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    initiative_id: int
    position: int
    title: str
    hint: str
    content: str
    updated_by: str
    updated_at: datetime
    draft: Optional[str] = None
    draft_by: Optional[str] = None
    draft_at: Optional[datetime] = None


class SectionOrder(BaseModel):
    ids: List[int] = Field(..., description="All section ids of the initiative, in the new order.")


class FromTemplate(BaseModel):
    template_id: int


class DraftIn(BaseModel):
    content: str = Field(..., min_length=1, description="Proposed Markdown for the section; a human approves it.")
    author: Literal["human", "agent"] = "agent"


class ApproveIn(BaseModel):
    content: Optional[str] = Field(None, description="Edited text to approve instead of the draft as it is.")


class VersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    section_id: int
    content: str
    author: str
    created_at: datetime


class InitiativeContext(BaseModel):
    combined: str


class SourceIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    content: Optional[str] = Field(None, description="Plain text or Markdown of the document.")
    pdf_base64: Optional[str] = Field(None, description="A PDF, base64-encoded; its text is extracted.")


class SourceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    initiative_id: int
    name: str
    size: int = 0
    created_at: datetime


class SourceDetail(SourceOut):
    content: str


FeatureStatus = Literal["PROPOSED", "ACCEPTED", "DEFERRED", "REJECTED"]


class FeatureCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    description: str = ""
    value: str = ""
    criteria: str = ""
    questions: str = ""
    source_id: Optional[int] = None


class FeatureUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    value: Optional[str] = None
    criteria: Optional[str] = None
    questions: Optional[str] = None
    status: Optional[FeatureStatus] = None


class FeatureOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    initiative_id: int
    source_id: Optional[int]
    epic_id: Optional[int]
    title: str
    description: str
    value: str
    criteria: str
    questions: str
    status: str
    created_at: datetime
    updated_at: datetime
