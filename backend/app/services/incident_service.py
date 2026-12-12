"""Ingesta de reportes: agrupación espacial, deduplicación visual y regla de evolución."""
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Literal

import redis.asyncio as aioredis
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import storage
from app.db.models import (
    AiJobType,
    AiStatus,
    EventType,
    Evidence,
    Incident,
    IncidentEvent,
    IncidentStatus,
    Trend,
)
from app.services import geo_service
from app.services.image_service import (
    HAMMING_DUPLICATE_THRESHOLD,
    ProcessedImage,
    build_media_key,
    hamming_distance,
)
from app.services.priority import (
    compute_priority_index,
    is_vital_corridor_candidate,
    vital_corridor_bonus,
)
from app.services.settings_service import get_settings_cached
from app.services.tracking import generate_tracking_code

ACTIVE_EXCLUDED = ("RESUELTO", "DESCARTADO")
RECENT_EVIDENCES_FOR_DEDUP = 5
INFRASTRUCTURE_HINTS = {"puente", "via", "poste_electrico", "colegio", "drenaje", "edificacion", "otro"}

Branch = Literal["A", "B", "C", "D"]


@dataclass
class ReportInput:
    image: ProcessedImage
    lat: float
    lng: float
    captured_at: datetime
    category_hint: str | None = None
    reporter_note: str | None = None


@dataclass
class ReportResult:
    branch: Branch
    incident_id: uuid.UUID
    tracking_code: str
    place_label: str
    is_duplicate: bool
    ai_scheduled: bool
    jobs: list[tuple[str, tuple[str, ...]]] = field(default_factory=list)


async def recalculate_priority(session: AsyncSession, incident: Incident, lat: float, lng: float) -> None:
    poi = await geo_service.nearest_poi(session, lat, lng)
    incident.nearest_poi_name = poi.name[:180] if poi else None
    incident.nearest_poi_distance_m = int(poi.distance_m) if poi else None
    corridor_pts = 0.0
    if is_vital_corridor_candidate(incident.infrastructure_type, incident.current_urgency):
        affected = await geo_service.corridor_affected_pois(session, lat, lng)
        corridor_pts = float(vital_corridor_bonus(incident.infrastructure_type, incident.current_urgency, len(affected)))
    incident.priority_index = compute_priority_index(
        incident.current_urgency, incident.confirmations_count, incident.trend,
        poi.impact_weight if poi else None, poi.distance_m if poi else None,
        corridor_bonus=corridor_pts)


async def _find_active_incident(
    session: AsyncSession, lat: float, lng: float, radius_m: int
) -> Incident | None:
    row = (await session.execute(
        text("SELECT id FROM incidents WHERE status NOT IN ('RESUELTO', 'DESCARTADO') "
             "AND ST_DWithin(geom::geography, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography, :r) "
             "ORDER BY ST_Distance(geom::geography, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography) "
             "LIMIT 1"),
        {"lat": lat, "lng": lng, "r": radius_m})).first()
    if row is None:
        return None
    # Bloqueo de fila: serializa reportes simultáneos sobre el mismo incidente.
    return await session.get(Incident, row[0], with_for_update=True)


async def _upload(image: ProcessedImage, when: datetime) -> str:
    key = build_media_key(when)
    await storage.upload_bytes(key, image.data)
    return key


async def ingest_report(
    session: AsyncSession, redis: aioredis.Redis, data: ReportInput
) -> ReportResult:
    cfg = await get_settings_cached(session, redis)
    lat, lng = data.lat, data.lng

    # Serializa la creación de incidentes en una misma celda (~110 m) para no duplicarlos.
    await session.execute(text("SELECT pg_advisory_xact_lock(hashtext(:cell))"),
                          {"cell": f"{round(lat, 3)}_{round(lng, 3)}"})

    incident = await _find_active_incident(session, lat, lng, cfg.dedup_radius_m)
    if incident is None:
        return await _branch_new(session, data)

    recent = (await session.scalars(
        select(Evidence).where(Evidence.incident_id == incident.id)
        .order_by(Evidence.created_at.desc()).limit(RECENT_EVIDENCES_FOR_DEDUP))).all()

    # Rama B: duplicado visual (0 tokens de IA, se reutiliza el objeto ya almacenado).
    closest = min(recent, key=lambda e: hamming_distance(e.phash, data.image.phash), default=None)
    if closest is not None and \
            hamming_distance(closest.phash, data.image.phash) <= HAMMING_DUPLICATE_THRESHOLD:
        session.add(Evidence(
            incident_id=incident.id, minio_key=closest.minio_key, phash=data.image.phash,
            captured_at=data.captured_at, reporter_note=data.reporter_note, is_duplicate=True,
            ai_triggered=False, ai_status=AiStatus.SKIPPED))
        incident.confirmations_count += 1
        await recalculate_priority(session, incident, lat, lng)
        return _result("B", incident, is_duplicate=True)

    key = await _upload(data.image, data.captured_at)
    pending_ai = await session.scalar(
        select(Evidence.id).where(Evidence.incident_id == incident.id,
                                  Evidence.ai_status == AiStatus.PENDING).limit(1))
    min_gap = timedelta(hours=cfg.evolution_min_hours)
    elapsed_ok = (
        incident.last_ai_eval_at is not None
        and data.captured_at - incident.last_ai_eval_at >= min_gap
        and incident.last_ai_evidence_id is not None
    )

    # Rama D: foto distinta con >= N horas desde la última evaluación => evolución con IA.
    if elapsed_ok and pending_ai is None:
        evidence = Evidence(
            incident_id=incident.id, minio_key=key, phash=data.image.phash,
            captured_at=data.captured_at, reporter_note=data.reporter_note, is_duplicate=False,
            ai_triggered=True, ai_job_type=AiJobType.EVOLUTION, ai_status=AiStatus.PENDING)
        session.add(evidence)
        await session.flush()
        incident.confirmations_count += 1
        await recalculate_priority(session, incident, lat, lng)
        result = _result("D", incident, ai_scheduled=True)
        assert incident.last_ai_evidence_id is not None
        result.jobs.append(("assess_evolution", (str(evidence.id), str(incident.last_ai_evidence_id))))
        return result

    # Rama C: foto distinta pero dentro de la ventana (o con evaluación pendiente) => solo histórico.
    session.add(Evidence(
        incident_id=incident.id, minio_key=key, phash=data.image.phash,
        captured_at=data.captured_at, reporter_note=data.reporter_note, is_duplicate=False,
        ai_triggered=False, ai_status=AiStatus.SKIPPED))
    incident.confirmations_count += 1
    await recalculate_priority(session, incident, lat, lng)
    return _result("C", incident)


async def _branch_new(session: AsyncSession, data: ReportInput) -> ReportResult:
    lat, lng = data.lat, data.lng
    place = await geo_service.resolve_ubigeo(session, lat, lng)  # 422 si está fuera de Perú
    label = await geo_service.resolve_place_label(session, lat, lng, place)
    key = await _upload(data.image, data.captured_at)

    hint = data.category_hint if data.category_hint in INFRASTRUCTURE_HINTS else None
    incident = Incident(
        id=uuid.uuid4(), tracking_code="", place_label=label, ubigeo_code=place.ubigeo_code,
        geom=f"SRID=4326;POINT({lng} {lat})", infrastructure_type=hint or "pendiente",
        status=IncidentStatus.REPORTADO, trend=Trend.INICIAL, confirmations_count=1,
        created_at=datetime.now(UTC))
    for _ in range(5):  # reintenta ante colisión (improbable) del código público
        incident.tracking_code = generate_tracking_code()
        try:
            async with session.begin_nested():
                session.add(incident)
                await session.flush()
            break
        except IntegrityError:
            session.expunge(incident)
    else:
        raise RuntimeError("No se pudo generar un código de seguimiento único.")

    evidence = Evidence(
        incident_id=incident.id, minio_key=key, phash=data.image.phash, captured_at=data.captured_at,
        reporter_note=data.reporter_note, is_duplicate=False, ai_triggered=True,
        ai_job_type=AiJobType.INITIAL, ai_status=AiStatus.PENDING)
    session.add(evidence)
    session.add(IncidentEvent(incident_id=incident.id, event_type=EventType.CREATED,
                              to_status="REPORTADO", notes="Reporte ciudadano inicial."))
    await session.flush()
    await recalculate_priority(session, incident, lat, lng)
    result = _result("A", incident, ai_scheduled=True)
    result.jobs.append(("assess_initial", (str(evidence.id),)))
    return result



def _result(branch: Branch, incident: Incident, is_duplicate: bool = False,
            ai_scheduled: bool = False) -> ReportResult:
    return ReportResult(branch=branch, incident_id=incident.id, tracking_code=incident.tracking_code,
                        place_label=incident.place_label, is_duplicate=is_duplicate,
                        ai_scheduled=ai_scheduled)



async def refresh_priority(session: AsyncSession, incident: Incident) -> None:
    """Recalcula `priority_index` leyendo las coordenadas del incidente desde PostGIS."""
    row = (await session.execute(
        text("SELECT ST_Y(geom), ST_X(geom) FROM incidents WHERE id = :id"), {"id": incident.id})).one()
    await recalculate_priority(session, incident, float(row[0]), float(row[1]))

