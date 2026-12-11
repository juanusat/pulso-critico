"""Métricas operativas: incidentes, ahorro de IA y estado de la cola."""
from datetime import UTC, datetime

import redis.asyncio as aioredis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.models import AiStatus, Evidence, Incident, SourceType
from app.schemas.admin import AiUsage, Metrics


async def collect_metrics(session: AsyncSession, redis: aioredis.Redis) -> Metrics:
    by_status = {s.value: n for s, n in (await session.execute(
        select(Incident.status, func.count()).group_by(Incident.status))).all()}
    citizen = Evidence.source_type == SourceType.CITIZEN
    evidences = await session.scalar(select(func.count()).select_from(Evidence).where(citizen)) or 0
    duplicates = await session.scalar(
        select(func.count()).select_from(Evidence).where(citizen, Evidence.is_duplicate)) or 0
    by_ai = {s: n for s, n in (await session.execute(
        select(Evidence.ai_status, func.count()).where(citizen).group_by(Evidence.ai_status))).all()}
    # Cada foto ciudadana que no disparó IA (duplicada o dentro de la ventana) es una llamada evitada.
    avoided = by_ai.get(AiStatus.SKIPPED, 0)

    today = f"{datetime.now(UTC):%Y-%m-%d}"
    stats = await redis.hgetall(f"ai:stats:{today}")  # type: ignore[misc]
    decoded = {(k.decode() if isinstance(k, bytes) else k): int(v) for k, v in stats.items()}
    paid = int(await redis.get(f"ai:paid_calls:{today}") or 0)
    queued = int(await redis.zcard("arq:queue"))
    return Metrics(
        incidents_total=sum(by_status.values()), incidents_by_status=by_status,
        evidences_total=evidences, duplicates_total=duplicates,
        duplicates_pct=round(100 * duplicates / evidences, 1) if evidences else 0.0,
        ai_calls_avoided=avoided, ai_completed=by_ai.get(AiStatus.COMPLETED, 0),
        ai_pending=by_ai.get(AiStatus.PENDING, 0), ai_failed=by_ai.get(AiStatus.FAILED, 0),
        queue_pending=queued,
        ai_today=AiUsage(
            by_provider={k: v for k, v in decoded.items() if not k.startswith("fail:")},
            failures={k.removeprefix("fail:"): v for k, v in decoded.items() if k.startswith("fail:")},
            paid_calls_today=paid, paid_calls_limit=get_settings().ai_max_paid_calls_per_day))
