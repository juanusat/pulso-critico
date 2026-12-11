"""Ciclo de vida del incidente y evidencias oficiales."""
from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.core import storage
from app.db.models import (
    AiStatus,
    EventType,
    Evidence,
    Incident,
    IncidentEvent,
    IncidentStatus,
    OfficialStage,
    SourceType,
    User,
)
from app.services.image_service import ProcessedImage, build_media_key

S = IncidentStatus
ALLOWED_TRANSITIONS: dict[IncidentStatus, set[IncidentStatus]] = {
    S.REPORTADO: {S.VERIFICADO, S.DESCARTADO},
    S.VERIFICADO: {S.EN_REPARACION, S.DESCARTADO},
    S.EN_REPARACION: {S.RESUELTO, S.DESCARTADO},
    S.RESUELTO: set(),
    S.DESCARTADO: set(),
}


class InvalidTransitionError(ValueError):
    pass


def check_transition(current: IncidentStatus, new: IncidentStatus) -> None:
    if new not in ALLOWED_TRANSITIONS[current]:
        allowed = ", ".join(sorted(s.value for s in ALLOWED_TRANSITIONS[current])) or "ninguna (estado final)"
        raise InvalidTransitionError(
            f"No se puede pasar de {current.value} a {new.value}. Transiciones permitidas: {allowed}.")


async def change_status(
    session: AsyncSession, incident: Incident, user: User, new: IncidentStatus, notes: str | None
) -> IncidentStatus:
    check_transition(incident.status, new)
    previous = incident.status
    incident.status = new
    session.add(IncidentEvent(
        incident_id=incident.id, actor_user_id=user.id, event_type=EventType.STATUS_CHANGED,
        from_status=previous.value, to_status=new.value, notes=notes))
    await session.flush()
    return previous


async def add_official_evidence(
    session: AsyncSession, incident: Incident, user: User, image: ProcessedImage,
    stage: OfficialStage, notes: str | None, new_status: IncidentStatus | None,
) -> Evidence:
    if new_status is not None:
        check_transition(incident.status, new_status)   # valida antes de subir nada
    now = datetime.now(UTC)
    key = build_media_key(now)
    await storage.upload_bytes(key, image.data)
    evidence = Evidence(
        incident_id=incident.id, source_type=SourceType.OFFICIAL, official_stage=stage,
        uploaded_by=user.id, minio_key=key, phash=image.phash, captured_at=now,
        reporter_note=notes, is_duplicate=False, ai_triggered=False, ai_status=AiStatus.SKIPPED)
    session.add(evidence)
    session.add(IncidentEvent(
        incident_id=incident.id, actor_user_id=user.id, event_type=EventType.OFFICIAL_PHOTO,
        notes=f"{stage.value}: {notes}" if notes else stage.value))
    await session.flush()
    if new_status is not None:
        await change_status(session, incident, user, new_status, notes)
    return evidence

