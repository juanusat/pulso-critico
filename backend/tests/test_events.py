import asyncio
import json

import pytest
import redis.asyncio as aioredis
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import get_settings
from app.core.security import create_token
from app.db.models import Incident, Role, User
from app.services.events import CHANNEL, can_see, event_stream
from tests.conftest import make_user
from tests.helpers import M20, mark_evaluated, photo, send  # noqa: F401


def _user(role: Role, scope: str | None) -> User:
    return User(email="x@y.pe", password_hash="x", full_name="x", entity_name="x", role=role, ubigeo_scope=scope)


@pytest.mark.parametrize(("role", "scope", "ubigeo", "expected"), [
    (Role.ADMIN, None, "200101", True), (Role.NACIONAL, None, "200101", True),
    (Role.REGIONAL, "14", "140105", True), (Role.REGIONAL, "14", "200101", False),
    (Role.LOCAL, "140101", "140101", True), (Role.LOCAL, "140101", "140105", False),
    (Role.LOCAL, "1401", "140105", True), (Role.REGIONAL, None, "140105", False),
])
def test_alcance_de_eventos_igual_al_de_consultas(role, scope, ubigeo, expected):
    assert can_see(_user(role, scope), ubigeo) is expected


@pytest.fixture
async def redis():
    r = aioredis.from_url(get_settings().redis_url, decode_responses=True)
    yield r
    await r.aclose()


async def collect(gen, n: int, timeout: float = 5.0, until: str | None = None) -> list[str]:
    """Lee fragmentos hasta tener `n` (o hasta que aparezca `until`)."""
    out: list[str] = []

    async def run() -> None:
        async for chunk in gen:
            out.append(chunk)
            if (until in "".join(out)) if until else len(out) >= n:
                return

    await asyncio.wait_for(run(), timeout)
    return out


async def never_disconnected() -> bool:
    return False


async def test_stream_filtra_por_jurisdiccion_y_envia_keepalive(redis):
    user = _user(Role.REGIONAL, "14")
    gen = event_stream(redis, user, never_disconnected, keepalive_s=0.2)
    task = asyncio.create_task(collect(gen, 4))
    await asyncio.sleep(0.3)                               # el generador ya está suscrito
    for ubigeo, code in [("200101", "PIURA"), ("140101", "CHICLAYO")]:
        await redis.publish(CHANNEL, json.dumps({"kind": "created", "ubigeo_code": ubigeo, "tracking_code": code}))
    chunks = await task
    text = "".join(chunks)
    assert chunks[0].startswith("retry: 3000") and "event: ready" in chunks[0]
    assert "CHICLAYO" in text and "PIURA" not in text           # el evento de otra región no se filtra
    assert "event: incident" in text
    assert ": keepalive" in text or len(chunks) >= 3
    await gen.aclose()


async def test_stream_termina_al_desconectarse_el_cliente(redis):
    calls = {"n": 0}

    async def disconnected() -> bool:
        calls["n"] += 1
        return calls["n"] > 1

    chunks = [c async for c in event_stream(redis, _user(Role.ADMIN, None), disconnected, keepalive_s=0.1)]
    assert "event: ready" in chunks[0]


async def test_ignora_mensajes_malformados(redis):
    gen = event_stream(redis, _user(Role.ADMIN, None), never_disconnected, keepalive_s=0.2)
    task = asyncio.create_task(collect(gen, 0, until='"OK"'))
    await asyncio.sleep(0.3)
    await redis.publish(CHANNEL, "esto no es json")
    await redis.publish(CHANNEL, json.dumps({"ubigeo_code": "140101", "tracking_code": "OK"}))
    text = "".join(await task)
    assert "OK" in text and "no es json" not in text
    await gen.aclose()


async def test_endpoint_requiere_autenticacion(client: AsyncClient):
    assert (await client.get("/api/incidents/stream")).status_code == 401


@pytest.fixture
def fake_download(monkeypatch):
    from app.core import storage

    async def download(key: str) -> bytes:
        return b"imagen"

    monkeypatch.setattr(storage, "download_bytes", download)


async def listen(redis) -> aioredis.client.PubSub:
    pubsub = redis.pubsub()
    await pubsub.subscribe(CHANNEL)
    await pubsub.get_message(timeout=1)                     # confirmación de suscripción
    return pubsub


async def next_event(pubsub) -> dict:
    msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=3)
    assert msg is not None, "no llegó ningún evento"
    return json.loads(msg["data"])


async def test_reporte_ciudadano_publica_creado_y_confirmado(client, session, world, queue, uploads, ip, redis):
    pubsub = await listen(redis)
    await send(client, ip, 0)
    created = await next_event(pubsub)
    assert created["kind"] == "created" and created["status"] == "REPORTADO"
    assert created["ubigeo_code"] == "140101" and created["lat"] and created["lng"]
    assert "reporter_note" not in created                       # nada sensible en el flujo en vivo
    await send(client, ip, 0, dlat=M20)
    assert (await next_event(pubsub))["kind"] == "confirmed"
    await pubsub.aclose()


async def test_cambio_de_estado_y_evaluacion_de_ia_publican_eventos(
    client, session, world, queue, uploads, ip, redis, fake_download
):
    from app.workers import arq_worker as w
    from tests.test_worker import (  # import local: reutiliza el contexto falso del worker
        FakeRouter,
        make_ctx,
    )

    await send(client, ip, 0)
    pubsub = await listen(redis)
    await w.assess_initial(make_ctx(session, FakeRouter(4.2)), *queue.jobs[0][1])
    evt = await next_event(pubsub)
    assert evt["kind"] == "assessed" and evt["current_urgency"] == 4.2 and evt["semaphore"] == "CIERRE_TOTAL"

    op = await make_user(session, Role.LOCAL, "140101")
    inc = (await session.scalars(select(Incident).where(Incident.ubigeo_code == "140101"))).one()
    r = await client.patch(f"/api/incidents/{inc.id}/status", json={"status": "VERIFICADO"},
                           headers={"Authorization": f"Bearer {create_token(op.id, 'access')}"})
    assert r.status_code == 200
    evt = await next_event(pubsub)
    assert evt["kind"] == "status" and evt["status"] == "VERIFICADO"
    await pubsub.aclose()


