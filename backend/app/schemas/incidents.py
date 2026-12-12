import uuid
from datetime import datetime
from typing import Annotated, Any

from pydantic import BaseModel, Field, StringConstraints

from app.db.models import EventType, IncidentStatus, OfficialStage, SourceType, Trend

Notes = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


class IncidentSummary(BaseModel):
    id: uuid.UUID
    tracking_code: str
    place_label: str
    ubigeo_code: str
    infrastructure_type: str
    status: IncidentStatus
    current_urgency: float | None
    trend: Trend
    priority_index: float
    semaphore: str | None
    confirmations_count: int
    nearest_poi_name: str | None
    nearest_poi_distance_m: int | None
    vital_corridor_alert: bool = False
    lat: float
    lng: float
    last_ai_eval_at: datetime | None
    created_at: datetime
    updated_at: datetime


class IncidentPage(BaseModel):
    items: list[IncidentSummary]
    total: int
    page: int
    page_size: int


class EvidenceOut(BaseModel):
    id: uuid.UUID
    source_type: SourceType
    official_stage: OfficialStage | None
    media_url: str
    captured_at: datetime
    reporter_note: str | None
    is_duplicate: bool
    ai_triggered: bool
    ai_job_type: str | None
    ai_status: str
    score_assigned: float | None
    previous_score: float | None
    delta: float | None
    ai_notes: str | None
    model_used: str | None
    uploaded_by_name: str | None = None


class EventOut(BaseModel):
    id: uuid.UUID
    event_type: EventType
    from_status: str | None
    to_status: str | None
    notes: str | None
    actor_name: str | None
    actor_entity: str | None
    created_at: datetime


class NearbyPoiOut(BaseModel):
    name: str
    category: str
    impact_weight: int
    distance_m: int


class CorridorPoiOut(NearbyPoiOut):
    lat: float
    lng: float


class VitalCorridorOut(BaseModel):
    interrupted: bool
    radius_m: int
    bonus_points: float
    affected_count: int
    by_category: dict[str, int]
    affected_services: list[CorridorPoiOut]


class IncidentDetail(IncidentSummary):
    ubigeo_name: str | None
    ai_summary: str | None
    recommended_action: str | None
    ai_details: dict[str, Any] | None
    evidences: list[EvidenceOut]
    events: list[EventOut]
    nearby_pois: list[NearbyPoiOut]
    vital_corridor: VitalCorridorOut | None = None


class StatusChange(BaseModel):
    status: IncidentStatus
    notes: Notes | None = Field(default=None)


class StatusChanged(BaseModel):
    id: uuid.UUID
    from_status: IncidentStatus
    status: IncidentStatus


class OfficialEvidenceCreated(BaseModel):
    evidence_id: uuid.UUID
    media_url: str
    status: IncidentStatus

