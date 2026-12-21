"""Resolución territorial (UBIGEO), lugares de referencia y servicios críticos cercanos."""
import uuid
from dataclasses import dataclass

from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import GeocodeCache

POI_NAMING_RADIUS_M = 80
POI_PRIORITY_RADIUS_M = 500
CORRIDOR_IMPACT_RADIUS_M = 2000
CORRIDOR_ESSENTIAL_CATEGORIES = ("HOSPITAL", "COLEGIO", "REFUGIO", "AGUA_SANEAMIENTO")
_CORRIDOR_CATS_SQL = ", ".join(f"'{c}'" for c in CORRIDOR_ESSENTIAL_CATEGORIES)

_POINT = "ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)"


class OutOfCoverageError(ValueError):
    """Las coordenadas no caen dentro de ningún distrito del Perú."""


@dataclass(frozen=True)
class Place:
    ubigeo_code: str
    district: str
    province: str
    department: str


@dataclass(frozen=True)
class NearbyPoi:
    name: str
    category: str
    impact_weight: int
    distance_m: float


@dataclass(frozen=True)
class CorridorPoi:
    name: str
    category: str
    impact_weight: int
    distance_m: float
    lat: float
    lng: float


async def resolve_ubigeo(session: AsyncSession, lat: float, lng: float) -> Place:
    row = (await session.execute(
        text(f"SELECT code, name, prov_name, dep_name FROM ubigeos "
             f"WHERE level = 'DIST' AND ST_Contains(geom, {_POINT}) LIMIT 1"),
        {"lat": lat, "lng": lng})).first()
    if row is None:
        raise OutOfCoverageError("Las coordenadas están fuera de la cobertura del Perú.")
    return Place(row[0], row[1], row[2] or "", row[3])


async def nearest_poi(
    session: AsyncSession, lat: float, lng: float, radius_m: float = POI_PRIORITY_RADIUS_M
) -> NearbyPoi | None:
    row = (await session.execute(
        text(f"SELECT name, category::text, impact_weight, "
             f"ST_Distance(geom::geography, {_POINT}::geography) AS d "
             f"FROM critical_pois WHERE ST_DWithin(geom::geography, {_POINT}::geography, :r) "
             f"ORDER BY d LIMIT 1"),
        {"lat": lat, "lng": lng, "r": radius_m})).first()
    return None if row is None else NearbyPoi(row[0], row[1], row[2], float(row[3]))


async def corridor_affected_pois(
    session: AsyncSession,
    lat: float,
    lng: float,
    radius_m: float = CORRIDOR_IMPACT_RADIUS_M,
    limit: int = 25,
) -> list[CorridorPoi]:
    """Servicios esenciales (hospitales, colegios, refugios, agua) en un radio de 2 km."""
    rows = (await session.execute(
        text(f"SELECT name, category::text, impact_weight, "
             f"ST_Distance(geom::geography, {_POINT}::geography) AS d, "
             f"ST_Y(geom), ST_X(geom) "
             f"FROM critical_pois "
             f"WHERE category::text IN ({_CORRIDOR_CATS_SQL}) "
             f"AND ST_DWithin(geom::geography, {_POINT}::geography, :r) "
             f"ORDER BY d LIMIT :lim"),
        {"lat": lat, "lng": lng, "r": radius_m, "lim": limit})).all()
    return [CorridorPoi(r[0], r[1], int(r[2]), float(r[3]), float(r[4]), float(r[5])) for r in rows]


async def vital_corridor_incident_ids(
    session: AsyncSession,
    incident_ids: list[uuid.UUID],
    radius_m: float = CORRIDOR_IMPACT_RADIUS_M,
) -> set[uuid.UUID]:
    """Devuelve los IDs de incidentes candidatos que afectan al menos un servicio esencial en 2 km."""
    if not incident_ids:
        return set()
    rows = (await session.execute(
        text(f"SELECT i.id FROM incidents i "
             f"WHERE i.id = ANY(:ids) "
             f"AND EXISTS ("
             f"  SELECT 1 FROM critical_pois p "
             f"  WHERE p.category::text IN ({_CORRIDOR_CATS_SQL}) "
             f"  AND ST_DWithin(p.geom::geography, i.geom::geography, :r)"
             f")"),
        {"ids": incident_ids, "r": radius_m})).all()
    return {r[0] for r in rows}


def _suffix(place: Place) -> str:
    return ", ".join(p for p in (place.district, place.province, place.department) if p)


async def resolve_place_label(
    session: AsyncSession, lat: float, lng: float, place: Place, poi: NearbyPoi | None = None
) -> str:
    """POI a ≤ 80 m > caché de geocodificación (4 decimales) > sector genérico."""
    if poi is None:
        poi = await nearest_poi(session, lat, lng, POI_NAMING_RADIUS_M)
    if poi is not None and poi.distance_m <= POI_NAMING_RADIUS_M:
        return f"{poi.name} — {_suffix(place)}"[:255]

    key = f"{round(lat, 4)}_{round(lng, 4)}"
    cached = await session.get(GeocodeCache, key)
    if cached is not None:
        return cached.place_label
    label = f"Sector próximo en {_suffix(place)}"[:255]
    await session.execute(
        insert(GeocodeCache).values(coord_key=key, place_label=label).on_conflict_do_nothing())
    return label

