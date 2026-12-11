"""Configuración dinámica del sistema (singleton en BD) con caché en Redis."""
import uuid
from typing import Any

import redis.asyncio as aioredis
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import SystemSettings
from app.schemas.admin import SettingsOut, SettingsPatch

CACHE_KEY = "system_settings"
CACHE_TTL_S = 60


def _to_out(row: SystemSettings) -> SettingsOut:
    return SettingsOut(
        public_map_enabled=row.public_map_enabled,
        public_map_max_radius_km=float(row.public_map_max_radius_km),
        dedup_radius_m=row.dedup_radius_m,
        evolution_min_hours=float(row.evolution_min_hours),
        updated_at=row.updated_at,
    )


async def _load_row(session: AsyncSession) -> SystemSettings:
    # Crea el registro singleton con los valores por defecto si todavía no existe.
    await session.execute(insert(SystemSettings).values(id=1).on_conflict_do_nothing())
    row = await session.scalar(select(SystemSettings).where(SystemSettings.id == 1))
    assert row is not None
    return row


async def get_settings_cached(session: AsyncSession, redis: aioredis.Redis) -> SettingsOut:
    cached = await redis.get(CACHE_KEY)
    if cached:
        return SettingsOut.model_validate_json(cached)
    out = _to_out(await _load_row(session))
    await redis.set(CACHE_KEY, out.model_dump_json(), ex=CACHE_TTL_S)
    return out


async def update_settings(
    session: AsyncSession, redis: aioredis.Redis, patch: SettingsPatch, admin_id: uuid.UUID
) -> SettingsOut:
    row = await _load_row(session)
    changes: dict[str, Any] = patch.model_dump(exclude_unset=True, exclude_none=True)
    for field, value in changes.items():
        setattr(row, field, value)
    row.updated_by = admin_id
    await session.flush()
    await session.refresh(row)
    await redis.delete(CACHE_KEY)  # invalidación inmediata
    return _to_out(row)

