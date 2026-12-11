"""Cola de trabajos (ARQ sobre Redis). Se abstrae para poder sustituirla en los tests."""
from typing import Protocol

from arq import create_pool
from arq.connections import ArqRedis, RedisSettings
from fastapi import Request

from app.core.config import get_settings


class JobQueue(Protocol):
    async def enqueue(self, function: str, *args: str) -> None: ...


class ArqQueue:
    def __init__(self) -> None:
        self._pool: ArqRedis | None = None

    async def _get_pool(self) -> ArqRedis:
        if self._pool is None:
            self._pool = await create_pool(RedisSettings.from_dsn(get_settings().redis_url))
        return self._pool

    async def enqueue(self, function: str, *args: str) -> None:
        pool = await self._get_pool()
        # `_job_id` evita encolar dos veces el mismo trabajo para la misma evidencia.
        await pool.enqueue_job(function, *args, _job_id=f"{function}:{args[0]}")

    async def aclose(self) -> None:
        if self._pool is not None:
            await self._pool.aclose()
            self._pool = None


def get_queue(request: Request) -> JobQueue:
    queue: JobQueue = request.app.state.queue
    return queue

