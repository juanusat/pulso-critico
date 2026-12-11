"""Capas temáticas del mapa operativo: zonas por daño acumulado (coropleta) y infraestructura crítica."""
import json
from decimal import Decimal
from typing import Any

import redis.asyncio as aioredis
from fastapi import HTTPException
from sqlalchemy import Select, func, literal_column, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import apply_jurisdiction_filter
from app.db.models import (
    CriticalPoi,
    Incident,
    PoiCategory,
    Role,
    Ubigeo,
    UbigeoLevel,
    User,
)

CODE_LENGTH = {UbigeoLevel.DEP: 2, UbigeoLevel.PROV: 4, UbigeoLevel.DIST: 6}
# Tolerancia de simplificación (grados) adicional al servir polígonos: menos bytes sin perder la forma.
SIMPLIFY = {UbigeoLevel.DEP: 0.01, UbigeoLevel.PROV: 0.004, UbigeoLevel.DIST: 0.0008}
GEOMETRY_CACHE_TTL_S = 3600
ACTIVE = ("RESUELTO", "DESCARTADO")


def scope_of(user: User) -> str:
    """Prefijo UBIGEO que delimita lo que el usuario puede ver ('' = todo el país)."""
    if user.role in (Role.ADMIN, Role.NACIONAL):
        return ""
    scope = user.ubigeo_scope or ""
    if not scope.isdigit() or len(scope) not in (2, 4, 6):
        raise HTTPException(403, "Su cuenta no tiene una jurisdicción válida asignada.")
    return scope


def apply_ubigeo_scope(query: Select[Any], user: User, column: Any) -> Select[Any]:
    """Equivalente de `apply_jurisdiction_filter` para tablas con código UBIGEO (polígonos, POIs)."""
    scope = scope_of(user)
    return query.where(column.startswith(scope, autoescape=True)) if scope else query


def default_level(user: User) -> UbigeoLevel:
    return UbigeoLevel.DEP if scope_of(user) == "" else UbigeoLevel.DIST


async def _geometries(
    session: AsyncSession, redis: aioredis.Redis, user: User, level: UbigeoLevel
) -> list[dict[str, Any]]:
    scope = scope_of(user)
    # Los 1 873 distritos del país pesarían ~5 MB: a escala nacional se simplifican más.
    tolerance = SIMPLIFY[level] * (4 if not scope and level == UbigeoLevel.DIST else 1)
    key = f"layers:zones:{scope or 'PE'}:{level.value}"
    cached = await redis.get(key)
    if cached:
        return json.loads(cached)  # type: ignore[no-any-return]
    query = apply_ubigeo_scope(
        select(Ubigeo.code, Ubigeo.name, Ubigeo.dep_name, Ubigeo.prov_name,
               func.ST_AsGeoJSON(func.ST_SimplifyPreserveTopology(Ubigeo.geom, tolerance), 4))
        .where(Ubigeo.level == level).order_by(Ubigeo.code), user, Ubigeo.code)
    rows = (await session.execute(query)).all()
    features = [{"code": c, "name": n, "dep_name": d, "prov_name": p, "geometry": json.loads(g)}
                for c, n, d, p, g in rows]
    await redis.set(key, json.dumps(features), ex=GEOMETRY_CACHE_TTL_S)
    return features


async def zones(session: AsyncSession, redis: aioredis.Redis, user: User, level: UbigeoLevel) -> dict[str, Any]:
    """Polígonos del nivel pedido con el daño acumulado de los incidentes activos de cada uno."""
    # La longitud va inline (valor interno, no del usuario): con un parámetro enlazado PostgreSQL
    # no reconoce el SELECT y el GROUP BY como la misma expresión.
    prefix = func.left(Incident.ubigeo_code, literal_column(str(CODE_LENGTH[level])))
    incidents = apply_jurisdiction_filter(
        select(prefix.label("code"), func.count().label("active"),
               func.max(Incident.current_urgency).label("max_u"),
               func.coalesce(func.sum(Incident.current_urgency), 0).label("damage"),
               func.coalesce(func.sum(Incident.priority_index), 0).label("priority"))
        .where(Incident.status.notin_(ACTIVE)).group_by(prefix), user)
    stats = {r.code: r for r in (await session.execute(incidents)).all()}

    features: list[dict[str, Any]] = []
    for g in await _geometries(session, redis, user, level):
        s = stats.get(g["code"])
        features.append({
            "type": "Feature", "id": g["code"], "geometry": g["geometry"],
            "properties": {
                "code": g["code"], "name": g["name"], "dep_name": g["dep_name"], "prov_name": g["prov_name"],
                "active_count": int(s.active) if s else 0,
                "max_urgency": float(s.max_u) if s and s.max_u is not None else None,
                "damage_index": float(Decimal(s.damage).quantize(Decimal("0.1"))) if s else 0.0,
                "priority_sum": float(Decimal(s.priority).quantize(Decimal("0.1"))) if s else 0.0,
            }})
    peak = max((f["properties"]["damage_index"] for f in features), default=0.0)
    return {"type": "FeatureCollection", "level": level.value, "max_damage_index": peak, "features": features}


async def pois_in_bbox(
    session: AsyncSession, user: User, bbox: tuple[float, float, float, float],
    categories: list[PoiCategory] | None, limit: int,
) -> list[dict[str, Any]]:
    min_lat, min_lng, max_lat, max_lng = bbox
    query = apply_ubigeo_scope(
        select(CriticalPoi.id, CriticalPoi.name, CriticalPoi.category, CriticalPoi.impact_weight,
               func.ST_Y(CriticalPoi.geom), func.ST_X(CriticalPoi.geom))
        .where(func.ST_Intersects(CriticalPoi.geom, func.ST_MakeEnvelope(min_lng, min_lat, max_lng, max_lat, 4326)))
        .order_by(CriticalPoi.impact_weight.desc(), CriticalPoi.name).limit(limit),
        user, CriticalPoi.ubigeo_code)
    if categories:
        query = query.where(CriticalPoi.category.in_(categories))
    rows = (await session.execute(query)).all()
    return [{"id": str(r[0]), "name": r[1], "category": r[2].value, "impact_weight": r[3],
             "lat": float(r[4]), "lng": float(r[5])} for r in rows]

