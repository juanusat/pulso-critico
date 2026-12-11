from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
import redis.asyncio as aioredis
from arq import Retry
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import storage
from app.core.config import get_settings
from app.db.models import AiStatus, EventType, Evidence, IncidentEvent, Trend
from app.schemas.ai import EvolutionAssessmentResult, InitialAssessmentResult
from app.services.ai_router import AiRouter, AllProvidersFailedError, MockVisionProvider
from app.services.priority import compute_priority_index
from app.workers import arq_worker as w
from tests.helpers import M20, mark_evaluated, only_incident, send

INITIAL = {"infrastructure_type": "puente", "urgency_score": 3.14, "summary": "Grietas en estribo.",
           "recommended_action": "Restringir el paso.", "resources": ["sacos terreros"], "confidence": 0.9}


class FakeRouter:
    def __init__(self, score: float = 3.14, fail: bool = False) -> None:
        self.score, self.fail, self.calls = score, fail, 0

    async def assess_initial(self, image: bytes, hint=None):
        self.calls += 1
        if self.fail:
            raise AllProvidersFailedError("simulado")
        return InitialAssessmentResult.model_validate({**INITIAL, "urgency_score": self.score}), "fake-1"

    async def assess_evolution(self, prev: bytes, cur: bytes, previous_score: Decimal, hours: float):
        self.calls += 1
        if self.fail:
            raise AllProvidersFailedError("simulado")
        return EvolutionAssessmentResult.model_validate({
            "urgency_score": self.score, "evolution_notes": f"{hours:.1f} h después",
            "recommended_action": "Apuntalar.", "trend": "ESTABLE"}), "fake-1"


class FakeArqRedis:
    def __init__(self) -> None:
        self.jobs: list[tuple] = []

    async def enqueue_job(self, function, *args, _job_id=None):
        self.jobs.append((function, args, _job_id))
        return object()


def make_ctx(session: AsyncSession, router, job_try: int = 1) -> dict:
    @asynccontextmanager
    async def factory():
        yield session

    return {"session_factory": factory, "router": router, "redis": FakeArqRedis(), "job_try": job_try,
            "rds": aioredis.from_url(get_settings().redis_url)}


@pytest.fixture(autouse=True)
def fake_download(monkeypatch):
    async def download(key: str) -> bytes:
        return b"imagen-" + key.encode()

    monkeypatch.setattr(storage, "download_bytes", download)


async def test_assess_initial_actualiza_incidente_evidencia_y_auditoria(client, session, world, queue, uploads, ip):
    await send(client, ip, 0)
    (_, args), = queue.jobs
    inc = await only_incident(session)
    before = inc.priority_index
    assert inc.current_urgency is None

    out = await w.assess_initial(make_ctx(session, FakeRouter()), *args)
    assert out == "ok:fake-1"
    await session.refresh(inc)
    assert inc.current_urgency == Decimal("3.2")                      # 3.14 normalizado
    assert inc.semaphore == "RESTRINGIDO" and inc.infrastructure_type == "puente"
    assert inc.last_ai_eval_at is not None and inc.last_ai_evidence_id is not None
    assert inc.priority_index > before and inc.trend == Trend.INICIAL
    assert inc.ai_details["resources"] == ["sacos terreros"]
    ev = (await session.scalars(select(Evidence))).one()
    assert (ev.ai_status, ev.score_assigned, ev.model_used) == (AiStatus.COMPLETED, Decimal("3.2"), "fake-1")
    events = (await session.scalars(select(IncidentEvent.event_type).where(IncidentEvent.incident_id == inc.id))).all()
    assert EventType.AI_INITIAL in events


async def test_el_job_es_idempotente(client, session, world, queue, uploads, ip):
    await send(client, ip, 0)
    (_, args), = queue.jobs
    router = FakeRouter()
    ctx = make_ctx(session, router)
    assert (await w.assess_initial(ctx, *args)).startswith("ok")
    assert await w.assess_initial(ctx, *args) == "omitido"
    assert router.calls == 1                                          # la IA no se invoca otra vez
    n = len((await session.scalars(select(IncidentEvent).where(IncidentEvent.event_type == EventType.AI_INITIAL))).all())
    assert n == 1


@pytest.mark.parametrize(("score", "delta", "trend"), [
    (4.2, "+1.8", Trend.EMPEORANDO), (2.4, "+0.0", Trend.ESTABLE), (1.4, "-1.0", Trend.MEJORANDO)])
async def test_evolucion_calcula_delta_y_tendencia_con_numeros(
    client, session, world, queue, uploads, ip, score, delta, trend
):
    await send(client, ip, 0)
    await w.assess_initial(make_ctx(session, FakeRouter(2.4)), *queue.jobs[0][1])
    inc = await only_incident(session)
    ev0 = (await session.scalars(select(Evidence))).one()
    await mark_evaluated(session, datetime.now(UTC) - timedelta(hours=3))   # ya pasaron > 2 h

    await send(client, ip, 1, dlat=M20)
    name, args = queue.jobs[-1]
    assert (name, args[1]) == ("assess_evolution", str(ev0.id))

    await w.assess_evolution(make_ctx(session, FakeRouter(score)), *args)
    new = (await session.scalars(select(Evidence).where(Evidence.id != ev0.id))).one()
    assert (new.previous_score, new.score_assigned) == (Decimal("2.4"), Decimal(str(score)))
    assert f"{new.delta:+.1f}" == delta and new.ai_status == AiStatus.COMPLETED
    await session.refresh(inc)
    assert inc.trend == trend and inc.current_urgency == Decimal(str(score))
    assert inc.last_ai_evidence_id == new.id
    # urgencia*18 + bono POI (peso 20 a < 150 m) + 2 confirmaciones*2.5 + bono de tendencia (+15 / 0 / -5)
    assert inc.priority_index == compute_priority_index(Decimal(str(score)), 2, trend, 20, inc.nearest_poi_distance_m)


async def test_fallo_de_ia_reintenta_con_backoff_y_al_final_marca_fallida(client, session, world, queue, uploads, ip):
    await send(client, ip, 0)
    (_, args), = queue.jobs
    for job_try, defer in [(1, 20), (2, 40)]:
        with pytest.raises(Retry) as exc:
            await w.assess_initial(make_ctx(session, FakeRouter(fail=True), job_try), *args)
        assert exc.value.defer_score == defer * 1000
    ev = (await session.scalars(select(Evidence))).one()
    assert ev.ai_status == AiStatus.PENDING                           # sigue pendiente mientras reintenta

    assert await w.assess_initial(make_ctx(session, FakeRouter(fail=True), 3), *args) == "fallido"
    await session.refresh(ev)
    assert ev.ai_status == AiStatus.FAILED and "AllProvidersFailedError" in ev.ai_notes


async def test_fallo_de_minio_tambien_se_reintenta(client, session, world, queue, uploads, ip, monkeypatch):
    async def broken(key: str) -> bytes:
        raise OSError("minio caído")

    monkeypatch.setattr(storage, "download_bytes", broken)
    await send(client, ip, 0)
    with pytest.raises(Retry):
        await w.assess_initial(make_ctx(session, FakeRouter()), *queue.jobs[0][1])


async def test_reencola_evidencias_pendientes_huerfanas(client, session, world, queue, uploads, ip):
    await send(client, ip, 0)
    ev = (await session.scalars(select(Evidence))).one()
    ctx = make_ctx(session, FakeRouter())
    assert await w.requeue_stale_pending(ctx) == 0                    # recién creada: no es huérfana
    ev.created_at = datetime.now(UTC) - timedelta(minutes=30)
    await session.flush()
    assert await w.requeue_stale_pending(ctx) == 1
    assert ctx["redis"].jobs == [("assess_initial", (str(ev.id),), f"assess_initial:{ev.id}")]


async def test_flujo_completo_con_proveedor_mock(client, session, world, queue, uploads, ip):
    """Reporte -> job -> evaluación -> 3 h después nueva foto -> evolución, todo con el mock determinístico."""
    router = AiRouter([MockVisionProvider()])
    ctx = make_ctx(session, router)
    await send(client, ip, 0)
    assert (await w.assess_initial(ctx, *queue.jobs[0][1])).endswith("mock-v1")
    inc = await only_incident(session)
    assert inc.current_urgency is not None and 1 <= inc.current_urgency <= 5

    inc.last_ai_eval_at = datetime.now(UTC) - timedelta(hours=3)
    await session.flush()
    await send(client, ip, 2, dlat=M20)
    assert queue.jobs[-1][0] == "assess_evolution"
    assert (await w.assess_evolution(ctx, *queue.jobs[-1][1])).endswith("mock-v1")
    await session.refresh(inc)
    assert inc.trend in (Trend.EMPEORANDO, Trend.ESTABLE, Trend.MEJORANDO)
    assert inc.confirmations_count == 2
    pending = (await session.scalars(select(Evidence).where(Evidence.ai_status == AiStatus.PENDING))).all()
    assert pending == []

