import asyncio
import csv
import io
import uuid
from collections import Counter
from collections.abc import Iterator
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy import Select, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import CurrentUser, RedisDep, SessionDep, apply_jurisdiction_filter
from app.core.config import get_settings
from app.core.errors import AppHTTPException
from app.db.models import (
    Evidence,
    Incident,
    IncidentEvent,
    IncidentStatus,
    OfficialStage,
    Trend,
    Ubigeo,
    User,
)
from app.schemas.incidents import (
    CorridorPoiOut,
    EventOut,
    EvidenceOut,
    IncidentDetail,
    IncidentPage,
    IncidentSummary,
    NearbyPoiOut,
    OfficialEvidenceCreated,
    StatusChange,
    StatusChanged,
    VitalCorridorOut,
)
from app.services import geo_service
from app.services import lifecycle_service as lifecycle
from app.services.events import event_stream, publish_incident_event
from app.services.image_service import ImageValidationError, process_image
from app.services.priority import is_vital_corridor_candidate, vital_corridor_bonus

router = APIRouter(prefix="/incidents", tags=["incidentes"])

SortKey = Literal["priority_index", "urgency", "updated_at"]
LAT = func.ST_Y(Incident.geom)
LNG = func.ST_X(Incident.geom)
GEOJSON_MAX = 20_000
CSV_MAX = 20_000
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _bbox(value: str | None) -> tuple[float, float, float, float] | None:
    """`min_lat,min_lng,max_lat,max_lng`."""
    if not value:
        return None
    try:
        min_lat, min_lng, max_lat, max_lng = (float(p) for p in value.split(","))
    except ValueError as exc:
        raise AppHTTPException(422, "bbox debe ser 'min_lat,min_lng,max_lat,max_lng'.", "INVALID_BBOX") from exc
    if not (-90 <= min_lat <= max_lat <= 90 and -180 <= min_lng <= max_lng <= 180):
        raise AppHTTPException(422, "bbox fuera de rango o con límites invertidos.", "INVALID_BBOX")
    return min_lat, min_lng, max_lat, max_lng


class Filters:
    def __init__(
        self,
        status: Annotated[IncidentStatus | None, Query()] = None,
        infrastructure_type: Annotated[str | None, Query(max_length=40)] = None,
        trend: Annotated[Trend | None, Query()] = None,
        min_urgency: Annotated[float | None, Query(ge=1.0, le=5.0)] = None,
        max_urgency: Annotated[float | None, Query(ge=1.0, le=5.0)] = None,
        search: Annotated[str | None, Query(max_length=80)] = None,
        bbox: Annotated[str | None, Query(max_length=100)] = None,
    ) -> None:
        self.status, self.infrastructure_type, self.trend = status, infrastructure_type, trend
        self.min_urgency, self.max_urgency, self.search = min_urgency, max_urgency, search
        self.bbox = _bbox(bbox)


FiltersDep = Annotated[Filters, Depends()]


def _filtered(user: User, f: Filters, query: Select[Any]) -> Select[Any]:
    query = apply_jurisdiction_filter(query, user)    # SIEMPRE antes que cualquier filtro del cliente
    if f.status:
        query = query.where(Incident.status == f.status)
    if f.infrastructure_type:
        query = query.where(Incident.infrastructure_type == f.infrastructure_type)
    if f.trend:
        query = query.where(Incident.trend == f.trend)
    if f.min_urgency is not None:
        query = query.where(Incident.current_urgency >= f.min_urgency)
    if f.max_urgency is not None:
        query = query.where(Incident.current_urgency <= f.max_urgency)
    if f.search:
        term = f.search.strip()
        query = query.where(or_(Incident.place_label.icontains(term, autoescape=True),
                                Incident.tracking_code.icontains(term, autoescape=True)))
    if f.bbox:
        min_lat, min_lng, max_lat, max_lng = f.bbox
        query = query.where(func.ST_Intersects(
            Incident.geom, func.ST_MakeEnvelope(min_lng, min_lat, max_lng, max_lat, 4326)))
    return query


def _order(sort: SortKey) -> list[Any]:
    if sort == "urgency":
        return [Incident.current_urgency.desc().nulls_last(), Incident.priority_index.desc()]
    if sort == "updated_at":
        return [Incident.updated_at.desc()]
    return [Incident.priority_index.desc(), Incident.updated_at.desc()]


_CLOSED_STATUSES = frozenset({IncidentStatus.RESUELTO, IncidentStatus.DESCARTADO})


def _summary(inc: Incident, lat: float, lng: float, vital_corridor_alert: bool = False) -> IncidentSummary:
    return IncidentSummary(
        id=inc.id, tracking_code=inc.tracking_code, place_label=inc.place_label,
        ubigeo_code=inc.ubigeo_code, infrastructure_type=inc.infrastructure_type, status=inc.status,
        current_urgency=float(inc.current_urgency) if inc.current_urgency is not None else None,
        trend=inc.trend, priority_index=float(inc.priority_index), semaphore=inc.semaphore,
        confirmations_count=inc.confirmations_count, nearest_poi_name=inc.nearest_poi_name,
        nearest_poi_distance_m=inc.nearest_poi_distance_m, vital_corridor_alert=vital_corridor_alert,
        lat=lat, lng=lng, last_ai_eval_at=inc.last_ai_eval_at, created_at=inc.created_at,
        updated_at=inc.updated_at)


@router.get("", response_model=IncidentPage)
async def list_incidents(
    user: CurrentUser, session: SessionDep, f: FiltersDep,
    sort: SortKey = "priority_index",
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 25,
) -> IncidentPage:
    base = _filtered(user, f, select(Incident, LAT, LNG))
    total = await session.scalar(select(func.count()).select_from(base.order_by(None).subquery())) or 0
    rows = (await session.execute(
        base.order_by(*_order(sort)).limit(page_size).offset((page - 1) * page_size))).all()
    candidate_ids = [
        i.id for i, _, _ in rows
        if i.status not in _CLOSED_STATUSES
        and is_vital_corridor_candidate(i.infrastructure_type, i.current_urgency)
    ]
    corridor_ids = await geo_service.vital_corridor_incident_ids(session, candidate_ids)
    return IncidentPage(items=[_summary(i, lat, lng, i.id in corridor_ids) for i, lat, lng in rows],
                        total=total, page=page, page_size=page_size)


@router.get("/stream")
async def stream(request: Request, user: CurrentUser, redis: RedisDep) -> StreamingResponse:
    """Server-Sent Events con los cambios de incidentes dentro de la jurisdicción del usuario."""
    return StreamingResponse(
        event_stream(redis, user, request.is_disconnected), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", "Connection": "keep-alive"})


@router.get("/geojson")
async def incidents_geojson(
    user: CurrentUser, session: SessionDep, f: FiltersDep, response: Response,
    limit: Annotated[int, Query(ge=1, le=GEOJSON_MAX)] = 10_000,
) -> dict[str, Any]:
    query = _filtered(user, f, select(
        Incident.id, Incident.tracking_code, Incident.place_label, Incident.infrastructure_type,
        Incident.status, Incident.current_urgency, Incident.trend, Incident.priority_index,
        Incident.semaphore, LAT, LNG))
    rows = (await session.execute(query.order_by(*_order("priority_index")).limit(limit))).all()
    response.headers["Cache-Control"] = "private, no-store"
    return {
        "type": "FeatureCollection",
        "features": [{
            "type": "Feature", "id": str(r[0]),
            "geometry": {"type": "Point", "coordinates": [r[10], r[9]]},
            "properties": {
                "id": str(r[0]), "tracking_code": r[1], "place_label": r[2], "infrastructure_type": r[3],
                "status": r[4].value, "current_urgency": float(r[5]) if r[5] is not None else None,
                "trend": r[6].value, "priority_index": float(r[7]), "semaphore": r[8]},
        } for r in rows],
        "truncated": len(rows) == limit,
    }


def _safe_cell(value: object) -> object:
    """Evita inyección de fórmulas al abrir el CSV en Excel/Sheets."""
    if isinstance(value, str) and value.startswith(_FORMULA_PREFIXES):
        return "'" + value
    return value


@router.get("/export.csv")
async def export_csv(user: CurrentUser, session: SessionDep, f: FiltersDep) -> StreamingResponse:
    query = _filtered(user, f, select(Incident, LAT, LNG))
    rows = (await session.execute(query.order_by(*_order("priority_index")).limit(CSV_MAX))).all()
    header = ["codigo", "lugar", "ubigeo", "tipo", "estado", "urgencia", "tendencia", "prioridad",
              "semaforo", "confirmaciones", "lat", "lng", "creado", "actualizado", "accion_recomendada"]

    def generate() -> Iterator[str]:
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(header)
        yield "\ufeff" + buf.getvalue()  # BOM: Excel reconoce UTF-8
        for inc, lat, lng in rows:
            buf.seek(0)
            buf.truncate()
            writer.writerow([_safe_cell(v) for v in (
                inc.tracking_code, inc.place_label, inc.ubigeo_code, inc.infrastructure_type,
                inc.status.value, inc.current_urgency, inc.trend.value, inc.priority_index, inc.semaphore,
                inc.confirmations_count, round(lat, 6), round(lng, 6), inc.created_at.isoformat(),
                inc.updated_at.isoformat(), inc.recommended_action)])
            yield buf.getvalue()

    return StreamingResponse(generate(), media_type="text/csv; charset=utf-8", headers={
        "Content-Disposition": 'attachment; filename="incidentes-priorizados.csv"',
        "Cache-Control": "private, no-store"})


async def _visible_incident(session: AsyncSession, user: User, incident_id: uuid.UUID,
                            lock: bool = False) -> Incident:
    query = apply_jurisdiction_filter(select(Incident).where(Incident.id == incident_id), user)
    if lock:
        query = query.with_for_update()
    incident = await session.scalar(query)
    if incident is None:  # 404 también fuera de jurisdicción: no revela que el incidente existe
        raise AppHTTPException(404, "Incidente no encontrado.", "NOT_FOUND")
    return incident


def _media(key: str) -> str:
    return f"/media/{key}"


@router.get("/{incident_id}", response_model=IncidentDetail)
async def incident_detail(incident_id: uuid.UUID, user: CurrentUser, session: SessionDep) -> IncidentDetail:
    incident = await _visible_incident(session, user, incident_id)
    coords = (await session.execute(
        select(LAT, LNG).where(Incident.id == incident.id))).one()
    evidences = (await session.execute(
        select(Evidence, User.full_name).outerjoin(User, User.id == Evidence.uploaded_by)
        .where(Evidence.incident_id == incident.id).order_by(Evidence.captured_at, Evidence.created_at))).all()
    events = (await session.execute(
        select(IncidentEvent, User.full_name, User.entity_name)
        .outerjoin(User, User.id == IncidentEvent.actor_user_id)
        .where(IncidentEvent.incident_id == incident.id).order_by(IncidentEvent.created_at))).all()
    pois = (await session.execute(text(
        "SELECT p.name, p.category::text, p.impact_weight, ST_Distance(p.geom::geography, i.geom::geography) d "
        "FROM critical_pois p, incidents i WHERE i.id = :id "
        "AND ST_DWithin(p.geom::geography, i.geom::geography, 500) ORDER BY d LIMIT 10"),
        {"id": incident.id})).all()
    ubigeo_name = await session.scalar(select(Ubigeo.name).where(Ubigeo.code == incident.ubigeo_code))

    vital_corridor: VitalCorridorOut | None = None
    if incident.status not in _CLOSED_STATUSES and is_vital_corridor_candidate(
        incident.infrastructure_type, incident.current_urgency
    ):
        affected = await geo_service.corridor_affected_pois(session, float(coords[0]), float(coords[1]))
        by_category = dict(Counter(p.category for p in affected))
        bonus = float(vital_corridor_bonus(incident.infrastructure_type, incident.current_urgency, len(affected)))
        vital_corridor = VitalCorridorOut(
            interrupted=len(affected) > 0,
            radius_m=geo_service.CORRIDOR_IMPACT_RADIUS_M,
            bonus_points=bonus,
            affected_count=len(affected),
            by_category=by_category,
            affected_services=[
                CorridorPoiOut(
                    name=p.name,
                    category=p.category,
                    impact_weight=p.impact_weight,
                    distance_m=int(p.distance_m),
                    lat=p.lat,
                    lng=p.lng,
                )
                for p in affected
            ],
        )

    def f(v: Any) -> float | None:
        return float(v) if v is not None else None

    summary = _summary(incident, coords[0], coords[1], bool(vital_corridor and vital_corridor.interrupted))
    return IncidentDetail(
        **summary.model_dump(), ubigeo_name=ubigeo_name, ai_summary=incident.ai_summary,
        recommended_action=incident.recommended_action, ai_details=incident.ai_details,
        evidences=[EvidenceOut(
            id=e.id, source_type=e.source_type, official_stage=e.official_stage, media_url=_media(e.minio_key),
            captured_at=e.captured_at, reporter_note=e.reporter_note, is_duplicate=e.is_duplicate,
            ai_triggered=e.ai_triggered, ai_job_type=e.ai_job_type.value if e.ai_job_type else None,
            ai_status=e.ai_status.value, score_assigned=f(e.score_assigned), previous_score=f(e.previous_score),
            delta=f(e.delta), ai_notes=e.ai_notes, model_used=e.model_used, uploaded_by_name=name,
        ) for e, name in evidences],
        events=[EventOut(id=ev.id, event_type=ev.event_type, from_status=ev.from_status, to_status=ev.to_status,
                         notes=ev.notes, actor_name=n, actor_entity=ent, created_at=ev.created_at)
                for ev, n, ent in events],
        nearby_pois=[NearbyPoiOut(name=p[0], category=p[1], impact_weight=p[2], distance_m=int(p[3]))
                     for p in pois],
        vital_corridor=vital_corridor)


@router.patch("/{incident_id}/status", response_model=StatusChanged)
async def update_status(incident_id: uuid.UUID, body: StatusChange, user: CurrentUser,
                        session: SessionDep, redis: RedisDep) -> StatusChanged:
    incident = await _visible_incident(session, user, incident_id, lock=True)
    try:
        previous = await lifecycle.change_status(session, incident, user, body.status, body.notes or None)
    except lifecycle.InvalidTransitionError as exc:
        raise AppHTTPException(409, str(exc), "INVALID_TRANSITION") from exc
    await session.commit()
    await publish_incident_event(session, redis, incident, "status")
    return StatusChanged(id=incident.id, from_status=previous, status=incident.status)


@router.post("/{incident_id}/official-evidence", response_model=OfficialEvidenceCreated, status_code=201)
async def official_evidence(
    incident_id: uuid.UUID, user: CurrentUser, session: SessionDep, redis: RedisDep,
    photo: Annotated[UploadFile, File()],
    official_stage: Annotated[OfficialStage, Form()],
    notes: Annotated[str | None, Form(max_length=300)] = None,
    new_status: Annotated[IncidentStatus | None, Form()] = None,
) -> OfficialEvidenceCreated:
    incident = await _visible_incident(session, user, incident_id, lock=True)
    raw = await photo.read(get_settings().max_upload_bytes + 1)
    try:
        image = await asyncio.to_thread(process_image, raw)
    except ImageValidationError as exc:
        raise AppHTTPException(422, str(exc), "INVALID_IMAGE") from exc
    try:
        evidence = await lifecycle.add_official_evidence(
            session, incident, user, image, official_stage, (notes or "").strip() or None, new_status)
    except lifecycle.InvalidTransitionError as exc:
        raise AppHTTPException(409, str(exc), "INVALID_TRANSITION") from exc
    await session.commit()
    await publish_incident_event(session, redis, incident, "official_photo")
    return OfficialEvidenceCreated(evidence_id=evidence.id, media_url=_media(evidence.minio_key),
                                   status=incident.status)

