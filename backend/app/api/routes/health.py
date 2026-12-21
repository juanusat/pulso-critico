import redis.asyncio as aioredis
from fastapi import APIRouter
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.core import storage
from app.core.config import get_settings

router = APIRouter(tags=["health"])


@router.get("/health/live")
async def live() -> dict[str, str]:
    return {"status": "ok"}


async def _check_postgis() -> bool:
    engine = create_async_engine(get_settings().database_url)
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        return True
    except Exception:
        return False
    finally:
        await engine.dispose()


async def _check_redis() -> bool:
    client = aioredis.from_url(get_settings().redis_url)  # type: ignore[no-untyped-call]
    try:
        return bool(await client.ping())
    except Exception:
        return False
    finally:
        await client.aclose()


async def _check_s3() -> bool:
    try:
        await storage.ensure_bucket()
        return True
    except Exception:
        return False


@router.get("/health")
async def health() -> dict[str, object]:
    checks = {
        "postgis": await _check_postgis(),
        "redis": await _check_redis(),
        "s3": await _check_s3(),
    }
    return {"status": "ok" if all(checks.values()) else "degraded", "checks": checks}

