import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_token
from app.db.models import (
    CriticalPoi,
    Incident,
    IncidentStatus,
    PoiCategory,
    Role,
    Trend,
    User,
)
from tests.conftest import make_user


def auth(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_token(user.id, 'access')}"}


def point(lon: float, lat: float) -> str:
    return f"SRID=4326;POINT({lon} {lat})"


@pytest.fixture
async def world(session: AsyncSession, territory):
    """Incidentes y POIs repartidos en Chiclayo (140101), JLO (140105) y Piura (200101)."""
    await session.execute(Incident.__table__.delete())
    rows = [
        ("A", "140101", -79.845, -6.765, 4.6, 120, IncidentStatus.REPORTADO),
        ("B", "140101", -79.844, -6.766, 2.2, 40, IncidentStatus.EN_REPARACION),
        ("C", "140101", -79.843, -6.764, 5.0, 150, IncidentStatus.RESUELTO),      # no cuenta: ya resuelto
        ("D", "140101", -79.842, -6.763, 3.0, 60, IncidentStatus.DESCARTADO),     # no cuenta: descartado
        ("E", "140105", -79.825, -6.745, 3.4, 80, IncidentStatus.VERIFICADO),
        ("F", "200101", -80.625, -5.185, 3.0, 60, IncidentStatus.REPORTADO),
    ]
    for key, ubigeo, lon, lat, urg, prio, status in rows:
        session.add(Incident(tracking_code=f"PC-L-{key}", place_label=f"Inc {key}", ubigeo_code=ubigeo,
                             geom=point(lon, lat), current_urgency=urg, priority_index=prio, status=status,
                             trend=Trend.ESTABLE))
    pois = [
        ("Puente Chiclayo", PoiCategory.PUENTE, "140101", -79.845, -6.765, 20),
        ("Hospital JLO", PoiCategory.HOSPITAL, "140105", -79.825, -6.745, 25),
        ("Colegio Piura", PoiCategory.COLEGIO, "200101", -80.625, -5.185, 10),
    ]
    for name, cat, ubigeo, lon, lat, w in pois:
        session.add(CriticalPoi(name=name, category=cat, impact_weight=w, ubigeo_code=ubigeo, geom=point(lon, lat)))
    await session.flush()


async def users(session: AsyncSession) -> dict[str, User]:
    return {
        "admin": await make_user(session, Role.ADMIN, None),
        "nacional": await make_user(session, Role.NACIONAL, None),
        "lambayeque": await make_user(session, Role.REGIONAL, "14"),
        "piura": await make_user(session, Role.REGIONAL, "20"),
        "chiclayo": await make_user(session, Role.LOCAL, "140101"),
        "provincia": await make_user(session, Role.LOCAL, "1401"),
    }


def by_code(body: dict) -> dict[str, dict]:
    return {f["properties"]["code"]: f["properties"] for f in body["features"]}


async def test_zonas_nacionales_por_departamento_con_dano_acumulado(client: AsyncClient, session, world, redis_clean):
    u = await users(session)
    body = (await client.get("/api/incidents/zones", headers=auth(u["nacional"]))).json()
    assert body["level"] == "DEP" and set(by_code(body)) == {"14", "20"}
    z = by_code(body)
    # Solo cuentan los incidentes activos: A (4.6), B (2.2) y E (3.4) en Lambayeque.
    assert z["14"]["active_count"] == 3 and z["14"]["damage_index"] == 10.2 and z["14"]["max_urgency"] == 4.6
    assert z["14"]["priority_sum"] == 240.0
    assert z["20"]["active_count"] == 1 and z["20"]["damage_index"] == 3.0
    assert body["max_damage_index"] == 10.2
    assert all(f["geometry"]["type"] in ("Polygon", "MultiPolygon") for f in body["features"])


async def test_niveles_provincia_y_distrito(client, session, world, redis_clean):
    h = auth((await users(session))["nacional"])
    prov = by_code((await client.get("/api/incidents/zones", headers=h, params={"level": "PROV"})).json())
    assert set(prov) == {"1401"} and prov["1401"]["active_count"] == 3
    dist = by_code((await client.get("/api/incidents/zones", headers=h, params={"level": "DIST"})).json())
    assert dist["140101"]["damage_index"] == 6.8 and dist["140101"]["active_count"] == 2
    assert dist["140105"]["damage_index"] == 3.4
    assert dist["200101"]["active_count"] == 1
    assert (await client.get("/api/incidents/zones", headers=h, params={"level": "XX"})).status_code == 422


async def test_zonas_respetan_la_jurisdiccion_de_cada_rol(client, session, world, redis_clean):
    u = await users(session)

    async def codes(name: str, **params) -> set[str]:
        r = await client.get("/api/incidents/zones", headers=auth(u[name]), params=params)
        assert r.status_code == 200
        return set(by_code(r.json()))

    assert await codes("lambayeque", level="DIST") == {"140101", "140105"}
    assert await codes("piura", level="DIST") == {"200101"}
    assert await codes("chiclayo") == {"140101"}                       # nivel por defecto: distrito
    assert await codes("provincia") == {"140101", "140105"}
    # Un usuario local no puede obtener el polígono (ni las cifras) de niveles superiores al suyo.
    assert await codes("chiclayo", level="PROV") == set()
    assert await codes("chiclayo", level="DEP") == set()
    # Las cifras de su zona no incluyen incidentes de otras jurisdicciones.
    z = by_code((await client.get("/api/incidents/zones", headers=auth(u["lambayeque"]), params={"level": "DEP"})).json())
    assert set(z) == {"14"} and z["14"]["active_count"] == 3


async def test_la_cache_de_geometrias_no_filtra_entre_jurisdicciones(client, session, world, redis_clean):
    u = await users(session)
    await client.get("/api/incidents/zones", headers=auth(u["nacional"]), params={"level": "DIST"})   # calienta la caché
    r = await client.get("/api/incidents/zones", headers=auth(u["piura"]), params={"level": "DIST"})
    assert set(by_code(r.json())) == {"200101"}


async def test_zonas_requieren_autenticacion(client):
    assert (await client.get("/api/incidents/zones")).status_code == 401
    assert (await client.get("/api/pois", params={"bbox": "-7,-80,-6,-79"})).status_code == 401


BBOX_ALL = "-7,-81,-5,-79"


async def test_pois_en_el_encuadre_con_filtro_de_jurisdiccion(client, session, world):
    u = await users(session)
    r = await client.get("/api/pois", headers=auth(u["nacional"]), params={"bbox": BBOX_ALL})
    assert {p["name"] for p in r.json()["items"]} == {"Puente Chiclayo", "Hospital JLO", "Colegio Piura"}
    assert r.json()["items"][0]["name"] == "Hospital JLO"              # ordenados por peso de impacto
    r = await client.get("/api/pois", headers=auth(u["piura"]), params={"bbox": BBOX_ALL})
    assert [p["name"] for p in r.json()["items"]] == ["Colegio Piura"]
    r = await client.get("/api/pois", headers=auth(u["chiclayo"]), params={"bbox": BBOX_ALL})
    assert [p["name"] for p in r.json()["items"]] == ["Puente Chiclayo"]


async def test_pois_filtros_de_categoria_encuadre_y_limite(client, session, world):
    h = auth((await users(session))["nacional"])
    r = await client.get("/api/pois", headers=h, params={"bbox": BBOX_ALL, "category": ["HOSPITAL", "COLEGIO"]})
    assert {p["category"] for p in r.json()["items"]} == {"HOSPITAL", "COLEGIO"}
    r = await client.get("/api/pois", headers=h, params={"bbox": "-6.8,-79.9,-6.7,-79.8"})     # solo Chiclayo/JLO
    assert {p["name"] for p in r.json()["items"]} == {"Puente Chiclayo", "Hospital JLO"}
    r = await client.get("/api/pois", headers=h, params={"bbox": BBOX_ALL, "limit": 1})
    assert len(r.json()["items"]) == 1 and r.json()["truncated"] is True


@pytest.mark.parametrize("bbox", ["1,2,3", "a,b,c,d", "10,0,5,1", "-91,0,0,0", "-20,-80,0,-70"])
async def test_pois_bbox_invalido_o_demasiado_grande(client, session, world, bbox):
    r = await client.get("/api/pois", headers=auth((await users(session))["nacional"]), params={"bbox": bbox})
    assert r.status_code == 422
    assert r.json()["code"] in ("INVALID_BBOX", "BBOX_TOO_LARGE")

