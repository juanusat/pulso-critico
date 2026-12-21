import json
from typing import Any

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import func, select

from app.api.deps import CurrentUser, RedisDep, SessionDep
from app.db.models import Role, Ubigeo

router = APIRouter(prefix="/jurisdiction", tags=["jurisdicción"])

CACHE_TTL_S = 3600
# Contorno aproximado del Perú para cuentas sin restricción territorial.
PERU_BBOX = [-81.4, -18.4, -68.6, -0.03]


def _national_feature() -> dict[str, Any]:
    w, s, e, n = PERU_BBOX
    return {
        "type": "Feature",
        "properties": {"code": None, "name": "Perú", "level": "NACIONAL"},
        "geometry": {"type": "Polygon", "coordinates": [[[w, s], [e, s], [e, n], [w, n], [w, s]]]},
    }


@router.get("/boundary")
async def boundary(user: CurrentUser, session: SessionDep, redis: RedisDep) -> dict[str, Any]:
    if user.role in (Role.ADMIN, Role.NACIONAL) or not user.ubigeo_scope:
        return _national_feature()

    key = f"jurisdiction:boundary:{user.ubigeo_scope}"
    cached = await redis.get(key)
    if cached:
        return json.loads(cached)  # type: ignore[no-any-return]

    row = (
        await session.execute(
            select(Ubigeo.code, Ubigeo.name, Ubigeo.level, func.ST_AsGeoJSON(Ubigeo.geom)).where(
                Ubigeo.code == user.ubigeo_scope
            )
        )
    ).first()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No se encontró el límite de su jurisdicción.")
    code, name, level, geojson = row
    feature = {
        "type": "Feature",
        "properties": {"code": code, "name": name, "level": level.value},
        "geometry": json.loads(geojson),
    }
    await redis.set(key, json.dumps(feature), ex=CACHE_TTL_S)
    return feature

