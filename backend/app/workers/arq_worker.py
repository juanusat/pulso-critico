"""Worker ARQ: evaluaciones de IA (inicial y evolución) y reencolado de trabajos huérfanos."""
import logging
import uuid
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from datetime import UTC, datetime, timedelta
from typing import Any

import redis.asyncio as aioredis
from arq import Retry, cron
from arq.connections import RedisSettings
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import storage
from app.core.config import get_settings
from app.db.models import AiJobType, AiStatus, Evidence, Incident
from app.db.session import SessionLocal, engine
from app.services import assessment_service as svc
from app.services.ai_router import AiRouter
from app.services.events import publish_incident_event

log = logging.getLogger(__name__)

MAX_TRIES = 3
STALE_AFTER = timedelta(minutes=10)
SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


def _backoff(job_try: int) -> int:
    return int(20 * 2 ** (job_try - 1))  # 20 s, 40 s, 80 s


async def _fail_or_retry(ctx: dict[str, Any], evidence_id: uuid.UUID, exc: Exception) -> None:
    job_try = int(ctx.get("job_try", 1))
    if job_try >= MAX_TRIES:
        log.error("Evaluación IA agotó %s intentos (evidencia %s): %s", MAX_TRIES, evidence_id, exc)
        factory: SessionFactory = ctx["session_factory"]
        async with factory() as session:
            await svc.mark_failed(session, evidence_id, type(exc).__name__)
            await session.commit()
        return
    log.warning("Evaluación IA falló (intento %s/%s): %s", job_try, MAX_TRIES, exc)
    raise Retry(defer=_backoff(job_try)) from exc


async def assess_initial(ctx: dict[str, Any], evidence_id: str) -> str:
    factory: SessionFactory = ctx["session_factory"]
    router: AiRouter = ctx["router"]
    eid = uuid.UUID(evidence_id)
    async with factory() as session:
        context = await svc.load_initial_context(session, eid)
    if context is None:
        return "omitido"
    try:
        image = await storage.download_bytes(context.minio_key)
        result, model = await router.assess_initial(image, context.category_hint)
    except Exception as exc:  # incluye AllProvidersFailedError y fallos de MinIO
        await _fail_or_retry(ctx, eid, exc)
        return "fallido"
    async with factory() as session:
        incident = await svc.apply_initial(session, eid, result, model)
        await session.commit()
        if incident is not None:
            await publish_incident_event(session, ctx["rds"], incident, "assessed")
    return f"ok:{model}" if incident is not None else "omitido"


async def assess_evolution(ctx: dict[str, Any], new_evidence_id: str, prev_evidence_id: str) -> str:
    factory: SessionFactory = ctx["session_factory"]
    router: AiRouter = ctx["router"]
    new_id, prev_id = uuid.UUID(new_evidence_id), uuid.UUID(prev_evidence_id)
    async with factory() as session:
        context = await svc.load_evolution_context(session, new_id, prev_id)
    if context is None:
        return "omitido"
    try:
        previous = await storage.download_bytes(context.prev_key)
        current = await storage.download_bytes(context.new_key)
        result, model = await router.assess_evolution(
            previous, current, context.previous_score, context.hours)
    except Exception as exc:
        await _fail_or_retry(ctx, new_id, exc)
        return "fallido"
    async with factory() as session:
        incident = await svc.apply_evolution(session, new_id, context.previous_score, result, model)
        await session.commit()
        if incident is not None:
            await publish_incident_event(session, ctx["rds"], incident, "assessed")
    return f"ok:{model}" if incident is not None else "omitido"


async def requeue_stale_pending(ctx: dict[str, Any]) -> int:
    """Reencola evidencias PENDING sin trabajo vivo (p. ej. Redis caído al recibir el reporte)."""
    factory: SessionFactory = ctx["session_factory"]
    arq_redis = ctx["redis"]
    cutoff = datetime.now(UTC) - STALE_AFTER
    count = 0
    async with factory() as session:
        rows = (await session.execute(
            select(Evidence.id, Evidence.ai_job_type, Incident.last_ai_evidence_id)
            .join(Incident, Incident.id == Evidence.incident_id)
            .where(Evidence.ai_status == AiStatus.PENDING, Evidence.created_at < cutoff,
                   Evidence.created_at > datetime.now(UTC) - timedelta(days=7)).limit(200))).all()
    for evidence_id, job_type, last_eval_id in rows:
        if job_type == AiJobType.EVOLUTION and last_eval_id is not None:
            job = await arq_redis.enqueue_job("assess_evolution", str(evidence_id), str(last_eval_id),
                                              _job_id=f"assess_evolution:{evidence_id}")
        elif job_type == AiJobType.INITIAL:
            job = await arq_redis.enqueue_job("assess_initial", str(evidence_id),
                                              _job_id=f"assess_initial:{evidence_id}")
        else:
            continue
        count += job is not None
    if count:
        log.info("Reencoladas %s evidencias PENDING huérfanas", count)
    return count


async def startup(ctx: dict[str, Any]) -> None:
    settings = get_settings()
    rds = aioredis.from_url(settings.redis_url)  # type: ignore[no-untyped-call]
    ctx["rds"] = rds
    ctx["router"] = AiRouter.from_settings(rds, settings)
    ctx["session_factory"] = SessionLocal
    await storage.ensure_bucket()
    log.info("Worker listo (modo IA: %s)", settings.ai_provider_mode)


async def shutdown(ctx: dict[str, Any]) -> None:
    await ctx["rds"].aclose()
    await engine.dispose()


class WorkerSettings:
    functions = [assess_initial, assess_evolution]
    cron_jobs = [cron(requeue_stale_pending, minute=set(range(0, 60, 5)), run_at_startup=True)]
    on_startup = startup
    on_shutdown = shutdown
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
    max_tries = MAX_TRIES
    # Con IA real el límite lo pone el token bucket (AI_FREE_RPM); esta concurrencia solo evita que
    # el sondeo de ARQ (poll_delay) sea el cuello de botella con proveedores rápidos o en modo mock.
    max_jobs = 16
    poll_delay = 0.2
    job_timeout = 180
    keep_result = 10

