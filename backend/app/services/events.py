"""Eventos de incidentes en tiempo real: Redis Pub/Sub -> Server-Sent Events."""
import asyncio
import json
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any, Literal

import redis.asyncio as aioredis
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Incident, Role, User

log = logging.getLogger(__name__)

CHANNEL = "pulso:incidents"
EventKind = Literal["created", "confirmed", "assessed", "status", "official_photo"]
KEEPALIVE_S = 15.0


async def publish_incident_event(
    session: AsyncSession, redis: aioredis.Redis, incident: Incident, kind: EventKind
) -> None:
    """Publica el estado resumido del incidente. Nunca falla la operación principal."""
    try:
        row = (await session.execute(
            text("SELECT ST_Y(geom), ST_X(geom) FROM incidents WHERE id = :id"), {"id": incident.id})).one()
        payload = {
            "kind": kind, "id": str(incident.id), "tracking_code": incident.tracking_code,
            "place_label": incident.place_label, "ubigeo_code": incident.ubigeo_code,
            "infrastructure_type": incident.infrastructure_type, "status": incident.status.value,
            "current_urgency": float(incident.current_urgency) if incident.current_urgency is not None else None,
            "trend": incident.trend.value, "priority_index": float(incident.priority_index),
            "confirmations_count": incident.confirmations_count, "semaphore": incident.semaphore,
            "lat": float(row[0]), "lng": float(row[1]),
        }
        await redis.publish(CHANNEL, json.dumps(payload))
    except Exception:
        log.exception("No se pudo publicar el evento %s del incidente %s", kind, incident.id)


def can_see(user: User, ubigeo_code: str) -> bool:
    """Misma regla territorial que `apply_jurisdiction_filter`, aplicada a eventos."""
    if user.role in (Role.ADMIN, Role.NACIONAL):
        return True
    scope = user.ubigeo_scope
    return bool(scope) and ubigeo_code.startswith(scope or "")


def _sse(event: str, data: str) -> str:
    return f"event: {event}\ndata: {data}\n\n"


async def event_stream(
    redis: aioredis.Redis, user: User, is_disconnected: Callable[[], Awaitable[bool]],
    keepalive_s: float = KEEPALIVE_S,
) -> AsyncIterator[str]:
    pubsub = redis.pubsub()
    await pubsub.subscribe(CHANNEL)
    try:
        yield "retry: 3000\n\n" + _sse("ready", json.dumps({"role": user.role.value}))
        while not await is_disconnected():
            message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=keepalive_s)
            if message is None:
                yield ": keepalive\n\n"
                continue
            raw = message["data"]
            try:
                payload: dict[str, Any] = json.loads(raw)
            except (TypeError, ValueError):
                continue
            if can_see(user, str(payload.get("ubigeo_code", ""))):
                yield _sse("incident", raw if isinstance(raw, str) else raw.decode())
    except asyncio.CancelledError:
        raise
    finally:
        await pubsub.unsubscribe(CHANNEL)
        await pubsub.aclose()  # type: ignore[no-untyped-call]

