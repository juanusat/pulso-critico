import asyncio
import logging
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile
from sqlalchemy import select, text

from app.api.deps import RedisDep, SessionDep
from app.core.config import get_settings
from app.core.errors import AppHTTPException
from app.core.queue import JobQueue, get_queue
from app.core.rate_limit import client_ip, enforce_rate_limit
from app.db.models import Incident
from app.schemas.admin import PublicConfig
from app.schemas.public import PublicIncident, PublicMap, ReportAccepted
from app.services.events import publish_incident_event
from app.services.geo_service import OutOfCoverageError
from app.services.image_service import ImageValidationError, process_image
from app.services.incident_service import ReportInput, ingest_report
from app.services.settings_service import get_settings_cached

log = logging.getLogger(__name__)
router = APIRouter(prefix="/public", tags=["público"])

MAX_REPORT_AGE = timedelta(days=30)
CLOCK_SKEW = timedelta(minutes=5)
MAX_PUBLIC_FEATURES = 500


@router.get("/config", response_model=PublicConfig)
async def public_config(session: SessionDep, redis: RedisDep, response: Response) -> PublicConfig:
    cfg = await get_settings_cached(session, redis)
    response.headers["Cache-Control"] = "public, max-age=15"
    return PublicConfig(
        public_map_enabled=cfg.public_map_enabled,
        public_map_max_radius_km=cfg.public_map_max_radius_km,
    )


async def _report_rate_limit(request: Request, redis: RedisDep) -> None:
    await enforce_rate_limit(redis, f"reports:{client_ip(request)}", get_settings().rate_limit_per_minute)


def _normalize_captured_at(value: datetime | None) -> datetime:
    now = datetime.now(UTC)
    if value is None:
        return now
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    if value > now + CLOCK_SKEW:
        return now  # reloj del dispositivo adelantado
    if now - value > MAX_REPORT_AGE:
        raise AppHTTPException(422, "La fecha de captura es demasiado antigua (máximo 30 días).",
                               code="CAPTURE_TOO_OLD")
    return min(value, now)


@router.post("/reports", response_model=ReportAccepted, status_code=202,
             dependencies=[Depends(_report_rate_limit)])
async def create_report(
    session: SessionDep,
    redis: RedisDep,
    queue: Annotated[JobQueue, Depends(get_queue)],
    photo: Annotated[UploadFile, File(description="Fotografía JPEG, PNG o WebP (máx. 3 MB)")],
    lat: Annotated[float, Form(ge=-90, le=90)],
    lng: Annotated[float, Form(ge=-180, le=180)],
    captured_at: Annotated[datetime | None, Form()] = None,
    category_hint: Annotated[str | None, Form(max_length=40)] = None,
    reporter_note: Annotated[str | None, Form(max_length=300)] = None,
) -> ReportAccepted:
    raw = await photo.read(get_settings().max_upload_bytes + 1)
    try:
        image = await asyncio.to_thread(process_image, raw)
    except ImageValidationError as exc:
        raise AppHTTPException(422, str(exc), code="INVALID_IMAGE") from exc

    data = ReportInput(
        image=image, lat=lat, lng=lng, captured_at=_normalize_captured_at(captured_at),
        category_hint=(category_hint or "").strip().lower() or None,
        reporter_note=(reporter_note or "").strip() or None)
    try:
        result = await ingest_report(session, redis, data)
    except OutOfCoverageError as exc:
        await session.rollback()
        raise AppHTTPException(422, str(exc), code="OUT_OF_COVERAGE") from exc
    await session.commit()
    incident = await session.get(Incident, result.incident_id)
    if incident is not None:
        await publish_incident_event(session, redis, incident, "created" if result.branch == "A" else "confirmed")

    for function, args in result.jobs:  # tras el commit: el worker ya puede leer la evidencia
        try:
            await queue.enqueue(function, *args)
        except Exception:
            log.exception("No se pudo encolar %s%s; la evidencia queda PENDING", function, args)
    return ReportAccepted(
        tracking_code=result.tracking_code, incident_id=result.incident_id,
        place_label=result.place_label, is_duplicate=result.is_duplicate,
        ai_scheduled=result.ai_scheduled)


@router.get("/reports/{tracking_code}", response_model=PublicIncident)
async def track_report(tracking_code: str, session: SessionDep) -> Incident:
    incident = await session.scalar(
        select(Incident).where(Incident.tracking_code == tracking_code.strip().upper()))
    if incident is None:
        raise AppHTTPException(404, "No encontramos un reporte con ese código.", code="NOT_FOUND")
    return incident


@router.get("/map", response_model=PublicMap)
async def public_map(
    session: SessionDep,
    redis: RedisDep,
    lat: Annotated[float, Query(ge=-90, le=90)],
    lng: Annotated[float, Query(ge=-180, le=180)],
    radius_km: Annotated[float | None, Query(gt=0, le=1000)] = None,
) -> PublicMap:
    cfg = await get_settings_cached(session, redis)
    if not cfg.public_map_enabled:
        raise AppHTTPException(403, "El mapa público está deshabilitado.", code="PUBLIC_MAP_DISABLED")
    effective_km = min(radius_km if radius_km is not None else cfg.public_map_max_radius_km,
                       cfg.public_map_max_radius_km)
    rows = (await session.execute(
        text("SELECT place_label, infrastructure_type, current_urgency, trend::text, status::text, "
             "confirmations_count, updated_at, ST_X(geom), ST_Y(geom) FROM incidents "
             "WHERE status <> 'DESCARTADO' AND ST_DWithin(geom::geography, "
             "ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography, :r) "
             "ORDER BY priority_index DESC LIMIT :n"),
        {"lat": lat, "lng": lng, "r": effective_km * 1000, "n": MAX_PUBLIC_FEATURES})).all()
    features = [{
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [r[7], r[8]]},
        "properties": {
            "place_label": r[0], "infrastructure_type": r[1],
            "current_urgency": float(r[2]) if r[2] is not None else None, "trend": r[3],
            "status": r[4], "confirmations_count": r[5], "updated_at": r[6].isoformat(),
        },
    } for r in rows]
    return PublicMap(features=features, effective_radius_km=effective_km, center={"lat": lat, "lng": lng})



