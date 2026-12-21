from typing import Annotated, Any

from fastapi import APIRouter, Query, Response

from app.api.deps import CurrentUser, RedisDep, SessionDep
from app.core.errors import AppHTTPException
from app.db.models import PoiCategory, UbigeoLevel
from app.services import layers_service

router = APIRouter(tags=["capas del mapa"])

POI_LIMIT = 1500


@router.get("/incidents/zones")
async def incident_zones(
    user: CurrentUser, session: SessionDep, redis: RedisDep, response: Response,
    level: UbigeoLevel | None = None,
) -> dict[str, Any]:
    """Zonas (departamento, provincia o distrito) con el daño acumulado de sus incidentes activos."""
    response.headers["Cache-Control"] = "private, no-store"
    return await layers_service.zones(session, redis, user, level or layers_service.default_level(user))


@router.get("/pois")
async def critical_pois(
    user: CurrentUser, session: SessionDep,
    bbox: Annotated[str, Query(description="min_lat,min_lng,max_lat,max_lng", max_length=100)],
    category: Annotated[list[PoiCategory] | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=POI_LIMIT)] = 800,
) -> dict[str, Any]:
    """Infraestructura crítica dentro del encuadre, restringida a la jurisdicción del usuario."""
    try:
        min_lat, min_lng, max_lat, max_lng = (float(p) for p in bbox.split(","))
    except ValueError as exc:
        raise AppHTTPException(422, "bbox debe ser 'min_lat,min_lng,max_lat,max_lng'.", "INVALID_BBOX") from exc
    if not (-90 <= min_lat <= max_lat <= 90 and -180 <= min_lng <= max_lng <= 180):
        raise AppHTTPException(422, "bbox fuera de rango o con límites invertidos.", "INVALID_BBOX")
    # Un encuadre enorme con miles de puntos no aporta nada en el mapa: se exige acercar.
    if (max_lat - min_lat) > 3.0 or (max_lng - min_lng) > 3.0:
        raise AppHTTPException(422, "Acerca el mapa para ver infraestructura crítica.", "BBOX_TOO_LARGE")
    items = await layers_service.pois_in_bbox(session, user, (min_lat, min_lng, max_lat, max_lng), category, limit)
    return {"items": items, "truncated": len(items) == limit}

