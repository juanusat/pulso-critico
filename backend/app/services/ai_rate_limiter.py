"""Token bucket en Redis (atómico, script Lua) para respetar la cuota gratuita de IA."""
import asyncio
import time

import redis.asyncio as aioredis

_LUA = """
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil then tokens = capacity; ts = now end
tokens = math.min(capacity, tokens + math.max(0, now - ts) * rate)
local wait = 0
if tokens >= 1 then
  tokens = tokens - 1
else
  wait = (1 - tokens) / rate
end
redis.call('HSET', key, 'tokens', tokens, 'ts', now)
redis.call('EXPIRE', key, 120)
return tostring(wait)
"""


class AiRateLimiter:
    """Permite como máximo `rpm` solicitudes por minuto (ráfaga inicial = rpm)."""

    def __init__(self, redis: aioredis.Redis, rpm: int, key: str = "ai:bucket:gemini") -> None:
        self._redis = redis
        self._rpm = max(1, rpm)
        self._key = key

    async def acquire(self, max_wait_s: float = 90.0) -> None:
        """Espera hasta obtener un token. Lanza TimeoutError si supera `max_wait_s`."""
        deadline = time.monotonic() + max_wait_s
        while True:
            raw = await self._redis.eval(  # type: ignore[misc]
                _LUA, 1, self._key, str(self._rpm), str(self._rpm / 60.0), str(time.time()))
            wait = float(raw)
            if wait <= 0:
                return
            if time.monotonic() + wait > deadline:
                raise TimeoutError("Cuota de IA agotada: no hay turno disponible a tiempo.")
            await asyncio.sleep(min(wait, 5.0))

