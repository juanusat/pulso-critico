import redis.asyncio as aioredis
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import create_token
from app.db.models import Role
from tests.conftest import PASSWORD, make_user


async def login(client: AsyncClient, email: str, password: str = PASSWORD):
    return await client.post("/api/auth/login", json={"email": email, "password": password})


async def test_login_me_y_refresh(client: AsyncClient, session: AsyncSession, territory):
    user = await make_user(session, Role.REGIONAL, "14")
    resp = await login(client, user.email)
    assert resp.status_code == 200
    tokens = resp.json()

    me = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert me.status_code == 200
    assert me.json()["role"] == "REGIONAL"
    assert me.json()["jurisdiction_name"] == "Lambayeque"

    ref = await client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert ref.status_code == 200
    assert "access_token" in ref.json()


async def test_login_rechaza_credenciales_invalidas(client: AsyncClient, session: AsyncSession):
    user = await make_user(session, Role.NACIONAL, None)
    bad = await login(client, user.email, "otra-clave")
    assert bad.status_code == 401
    assert bad.json()["detail"] == "Correo o contraseña incorrectos."
    assert (await login(client, "noexiste@prueba.pe")).status_code == 401


async def test_usuario_inactivo_no_entra(client: AsyncClient, session: AsyncSession):
    user = await make_user(session, Role.NACIONAL, None, active=False)
    assert (await login(client, user.email)).status_code == 401


async def test_tokens_no_son_intercambiables(client: AsyncClient, session: AsyncSession):
    user = await make_user(session, Role.NACIONAL, None)
    refresh = create_token(user.id, "refresh")
    access = create_token(user.id, "access")
    assert (await client.get("/api/auth/me", headers={"Authorization": f"Bearer {refresh}"})).status_code == 401
    assert (await client.post("/api/auth/refresh", json={"refresh_token": access})).status_code == 401
    assert (await client.get("/api/auth/me")).status_code == 401


async def test_boundary_devuelve_poligono_de_su_jurisdiccion(
    client: AsyncClient, session: AsyncSession, territory
):
    r = aioredis.from_url(get_settings().redis_url)
    await r.delete("jurisdiction:boundary:140101")
    await r.aclose()
    user = await make_user(session, Role.LOCAL, "140101")
    token = create_token(user.id, "access")
    resp = await client.get("/api/jurisdiction/boundary", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["properties"]["code"] == "140101"
    assert body["geometry"]["type"] == "MultiPolygon"


async def test_boundary_nacional_es_el_contorno_del_pais(client: AsyncClient, session: AsyncSession):
    user = await make_user(session, Role.NACIONAL, None)
    token = create_token(user.id, "access")
    resp = await client.get("/api/jurisdiction/boundary", headers={"Authorization": f"Bearer {token}"})
    assert resp.json()["properties"]["level"] == "NACIONAL"

