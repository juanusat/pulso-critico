import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel

from app.db.models import IncidentStatus, Trend


class ReportAccepted(BaseModel):
    tracking_code: str
    incident_id: uuid.UUID
    place_label: str
    is_duplicate: bool
    ai_scheduled: bool


class PublicIncident(BaseModel):
    """Vista pública de un incidente: sin notas internas, correos ni datos de operadores."""

    tracking_code: str
    place_label: str
    infrastructure_type: str
    status: IncidentStatus
    current_urgency: float | None
    trend: Trend
    confirmations_count: int
    created_at: datetime
    updated_at: datetime


class PublicMap(BaseModel):
    type: str = "FeatureCollection"
    features: list[dict[str, Any]]
    effective_radius_km: float
    center: dict[str, float]

