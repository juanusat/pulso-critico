import pytest
import redis.asyncio as aioredis
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import create_token
from app.db.models import Role, User
from tests.conftest import PASSWORD, make_user


def auth(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_token(user.id, 'access')}"}


@pytest.fixture(autouse=True)
async def limpiar_cache():
    r = aioredis.from_url(get_settings().redis_url)
    await r.delete("system_settings")
    yield
    await r.delete("system_settings")
    await r.aclose()


async def test_config_publica_y_toggle_con_radio(client: AsyncClient, session: AsyncSession):
    admin = await make_user(session, Role.ADMIN, None)
    pub = (await client.get("/api/public/config")).json()
    assert pub == {"public_map_enabled": True, "public_map_max_radius_km": 5.0}

    r = await client.patch("/api/admin/settings", headers=auth(admin),
                           json={"public_map_enabled": False, "public_map_max_radius_km": 12.5})
    assert r.status_code == 200
    # La caché se invalida al instante: el cambio se ve de inmediato en el endpoint público.
    assert (await client.get("/api/public/config")).json() == {
        "public_map_enabled": False, "public_map_max_radius_km": 12.5}
    assert (await client.get("/api/public/config")).headers["cache-control"] == "public, max-age=15"


@pytest.mark.parametrize("body", [
    {"public_map_max_radius_km": 0.4}, {"public_map_max_radius_km": 50.1},
    {"dedup_radius_m": 0}, {"campo_inventado": 1},
])
async def test_ajustes_fuera_de_rango_se_rechazan(client: AsyncClient, session: AsyncSession, body):
    admin = await make_user(session, Role.ADMIN, None)
    r = await client.patch("/api/admin/settings", headers=auth(admin), json=body)
    assert r.status_code == 422
    assert r.json()["detail"] == "Datos de entrada inválidos."


@pytest.mark.parametrize("role,scope", [(Role.NACIONAL, None), (Role.REGIONAL, "14"), (Role.LOCAL, "140101")])
async def test_solo_admin_accede_a_administracion(
    client: AsyncClient, session: AsyncSession, territory, role, scope
):
    user = await make_user(session, role, scope)
    for method, url in [("GET", "/api/admin/settings"), ("GET", "/api/admin/users"),
                        ("GET", "/api/admin/ubigeos")]:
        assert (await client.request(method, url, headers=auth(user))).status_code == 403
    assert (await client.get("/api/admin/settings")).status_code == 401


async def test_crud_de_usuarios_con_jurisdiccion(client: AsyncClient, session: AsyncSession, territory):
    admin = await make_user(session, Role.ADMIN, None)
    h = auth(admin)
    body = {"email": "  Muni.Chiclayo@Prueba.PE ", "password": "una-clave-larga-1",
            "full_name": "Ana Pérez", "entity_name": "Municipalidad de Chiclayo",
            "role": "LOCAL", "ubigeo_scope": "140101"}
    r = await client.post("/api/admin/users", headers=h, json=body)
    assert r.status_code == 201, r.text
    created = r.json()
    assert created["email"] == "muni.chiclayo@prueba.pe" and created["ubigeo_scope_name"] == "Chiclayo"
    assert "password" not in created and "password_hash" not in created

    assert (await client.post("/api/admin/users", headers=h, json=body)).status_code == 409
    login = await client.post("/api/auth/login",
                              json={"email": "muni.chiclayo@prueba.pe", "password": "una-clave-larga-1"})
    assert login.status_code == 200

    # Cambio de jurisdicción y desactivación
    uid = created["id"]
    r = await client.patch(f"/api/admin/users/{uid}", headers=h, json={"ubigeo_scope": "140105"})
    assert r.status_code == 200 and r.json()["ubigeo_scope"] == "140105"
    r = await client.patch(f"/api/admin/users/{uid}", headers=h, json={"is_active": False})
    assert r.json()["is_active"] is False
    login = await client.post("/api/auth/login",
                              json={"email": "muni.chiclayo@prueba.pe", "password": "una-clave-larga-1"})
    assert login.status_code == 401


@pytest.mark.parametrize("role,scope", [
    ("REGIONAL", None), ("REGIONAL", "1401"), ("LOCAL", "14"), ("NACIONAL", "14"), ("LOCAL", "999999"),
])
async def test_usuario_con_alcance_incoherente_se_rechaza(
    client: AsyncClient, session: AsyncSession, territory, role, scope
):
    admin = await make_user(session, Role.ADMIN, None)
    r = await client.post("/api/admin/users", headers=auth(admin), json={
        "email": "x@prueba.pe", "password": PASSWORD, "full_name": "X Y",
        "entity_name": "Entidad", "role": role, "ubigeo_scope": scope})
    assert r.status_code == 422


async def test_admin_no_puede_desactivarse_ni_degradarse(client: AsyncClient, session: AsyncSession):
    admin = await make_user(session, Role.ADMIN, None)
    for body in ({"is_active": False}, {"role": "NACIONAL"}):
        r = await client.patch(f"/api/admin/users/{admin.id}", headers=auth(admin), json=body)
        assert r.status_code == 400


async def test_busqueda_de_ubigeos(client: AsyncClient, session: AsyncSession, territory):
    admin = await make_user(session, Role.ADMIN, None)
    h = auth(admin)
    r = await client.get("/api/admin/ubigeos", headers=h, params={"level": "DIST", "q": "chiclayo"})
    assert [u["code"] for u in r.json()] == ["140101"]
    r = await client.get("/api/admin/ubigeos", headers=h, params={"q": "14"})
    assert {"14", "1401", "140101", "140105"} <= {u["code"] for u in r.json()}
    r = await client.get("/api/admin/ubigeos", headers=h, params={"q": "%"})
    assert r.json() == []  # el comodín se escapa



async def test_listado_de_cuentas_incluye_el_nombre_de_la_jurisdiccion(client: AsyncClient, session: AsyncSession, territory):
    admin = await make_user(session, Role.ADMIN, None)
    await make_user(session, Role.REGIONAL, "14", email="reg@prueba.pe")
    await make_user(session, Role.LOCAL, "140105", email="loc@prueba.pe")
    rows = (await client.get("/api/admin/users", headers=auth(admin))).json()
    names = {r["email"]: r["ubigeo_scope_name"] for r in rows}
    assert names["reg@prueba.pe"] == "Lambayeque" and names["loc@prueba.pe"] == "José Leonardo Ortiz"
    assert names[admin.email] is None
