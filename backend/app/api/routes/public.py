from fastapi import APIRouter, Response

from app.api.deps import RedisDep, SessionDep
from app.schemas.admin import PublicConfig
from app.services.settings_service import get_settings_cached

router = APIRouter(prefix="/public", tags=["público"])


@router.get("/config", response_model=PublicConfig)
async def public_config(session: SessionDep, redis: RedisDep, response: Response) -> PublicConfig:
    cfg = await get_settings_cached(session, redis)
    response.headers["Cache-Control"] = "public, max-age=15"
    return PublicConfig(
        public_map_enabled=cfg.public_map_enabled,
        public_map_max_radius_km=cfg.public_map_max_radius_km,
    )

