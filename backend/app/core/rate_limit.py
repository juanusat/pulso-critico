"""Rate limiting por IP real con ventana deslizante en Redis (sorted set)."""
import logging
import time
import uuid

import redis.asyncio as aioredis
from fastapi import Request

from app.core.errors import AppHTTPException

log = logging.getLogger(__name__)


def client_ip(request: Request) -> str:
    """IP real: `CF-Connecting-IP` (Cloudflare) > primer `X-Forwarded-For` > socket."""
    cf = request.headers.get("cf-connecting-ip")
    if cf:
        return cf.strip()
    xff = request.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[0].strip()
    return request.client.host if request.client else "desconocida"


async def enforce_rate_limit(
    redis: aioredis.Redis, key: str, limit: int, window_s: int = 60
) -> None:
    """Lanza 429 si la clave supera `limit` solicitudes en `window_s` segundos."""
    now = time.time()
    redis_key = f"rl:{key}"
    try:
        pipe = redis.pipeline()
        pipe.zremrangebyscore(redis_key, 0, now - window_s)
        pipe.zadd(redis_key, {f"{now}:{uuid.uuid4().hex[:8]}": now})
        pipe.zcard(redis_key)
        pipe.expire(redis_key, window_s + 5)
        _, _, count, _ = await pipe.execute()
    except aioredis.RedisError:
        log.warning("Redis no disponible: rate limit omitido para %s", key)
        return
    if count > limit:
        raise AppHTTPException(
            429, "Demasiados reportes desde su conexión. Intente nuevamente en un minuto.",
            code="RATE_LIMITED", headers={"Retry-After": str(window_s)},
        )

