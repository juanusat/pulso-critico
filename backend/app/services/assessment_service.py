"""Aplicación de resultados de IA sobre incidentes y evidencias (lógica de negocio del worker)."""
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import AiStatus, EventType, Evidence, Incident, IncidentEvent, Trend
from app.schemas.ai import EvolutionAssessmentResult, InitialAssessmentResult
from app.services.incident_service import refresh_priority
from app.services.priority import normalize_urgency


@dataclass(frozen=True)
class InitialContext:
    evidence_id: uuid.UUID
    minio_key: str
    category_hint: str | None


@dataclass(frozen=True)
class EvolutionContext:
    new_id: uuid.UUID
    prev_id: uuid.UUID
    new_key: str
    prev_key: str
    previous_score: Decimal
    hours: float


async def load_initial_context(session: AsyncSession, evidence_id: uuid.UUID) -> InitialContext | None:
    ev = await session.get(Evidence, evidence_id)
    if ev is None or ev.ai_status != AiStatus.PENDING:
        return None  # ya procesada, o inexistente: el job es idempotente
    incident = await session.get(Incident, ev.incident_id)
    assert incident is not None
    hint = None if incident.infrastructure_type == "pendiente" else incident.infrastructure_type
    return InitialContext(ev.id, ev.minio_key, hint)


async def load_evolution_context(
    session: AsyncSession, new_id: uuid.UUID, prev_id: uuid.UUID
) -> EvolutionContext | None:
    new, prev = await session.get(Evidence, new_id), await session.get(Evidence, prev_id)
    if new is None or prev is None or new.ai_status != AiStatus.PENDING:
        return None
    incident = await session.get(Incident, new.incident_id)
    assert incident is not None
    previous = prev.score_assigned if prev.score_assigned is not None else incident.current_urgency
    hours = max(0.0, (new.captured_at - prev.captured_at).total_seconds() / 3600)
    return EvolutionContext(new.id, prev.id, new.minio_key, prev.minio_key,
                            previous if previous is not None else Decimal("3.0"), hours)


def _details(result: InitialAssessmentResult | EvolutionAssessmentResult, model: str) -> dict[str, object]:
    return {"resources": result.resources, "secondary_risks": result.secondary_risks,
            "confidence": result.confidence, "model": model}


async def apply_initial(
    session: AsyncSession, evidence_id: uuid.UUID, result: InitialAssessmentResult, model: str
) -> Incident | None:
    ev = await session.get(Evidence, evidence_id)
    if ev is None or ev.ai_status != AiStatus.PENDING:
        return None
    incident = await session.get(Incident, ev.incident_id, with_for_update=True)
    assert incident is not None
    now = datetime.now(UTC)
    score = normalize_urgency(result.urgency_score)

    ev.ai_status, ev.score_assigned, ev.ai_notes, ev.model_used = (
        AiStatus.COMPLETED, score, result.summary, model[:100])
    incident.current_urgency = score
    incident.trend = Trend.INICIAL
    incident.last_ai_eval_at, incident.last_ai_evidence_id = now, ev.id
    incident.ai_summary, incident.recommended_action = result.summary, result.recommended_action
    incident.semaphore, incident.ai_details = result.semaphore, _details(result, model)
    if result.infrastructure_type != "otro" or incident.infrastructure_type == "pendiente":
        incident.infrastructure_type = result.infrastructure_type
    session.add(IncidentEvent(incident_id=incident.id, event_type=EventType.AI_INITIAL,
                              notes=f"Urgencia {score} ({model})"))
    await session.flush()
    await refresh_priority(session, incident)
    return incident


def trend_from_delta(delta: Decimal) -> Trend:
    return Trend.EMPEORANDO if delta > 0 else Trend.MEJORANDO if delta < 0 else Trend.ESTABLE


async def apply_evolution(
    session: AsyncSession, new_id: uuid.UUID, previous_score: Decimal,
    result: EvolutionAssessmentResult, model: str,
) -> Incident | None:
    ev = await session.get(Evidence, new_id)
    if ev is None or ev.ai_status != AiStatus.PENDING:
        return None
    incident = await session.get(Incident, ev.incident_id, with_for_update=True)
    assert incident is not None
    now = datetime.now(UTC)
    score = normalize_urgency(result.urgency_score)
    previous = normalize_urgency(previous_score)
    delta = score - previous                      # la tendencia sale del número, no del texto del modelo
    trend = trend_from_delta(delta)

    ev.ai_status, ev.score_assigned, ev.previous_score, ev.delta = (
        AiStatus.COMPLETED, score, previous, delta)
    ev.ai_notes, ev.model_used = result.evolution_notes, model[:100]
    incident.current_urgency, incident.trend = score, trend
    incident.last_ai_eval_at, incident.last_ai_evidence_id = now, ev.id
    incident.recommended_action = result.recommended_action
    incident.ai_summary = result.evolution_notes
    incident.semaphore, incident.ai_details = result.semaphore, _details(result, model)
    session.add(IncidentEvent(incident_id=incident.id, event_type=EventType.AI_EVOLUTION,
                              notes=f"{previous} → {score} ({delta:+.1f}), {trend.value} ({model})"))
    await session.flush()
    await refresh_priority(session, incident)
    return incident


async def mark_failed(session: AsyncSession, evidence_id: uuid.UUID, reason: str) -> None:
    ev = await session.get(Evidence, evidence_id)
    if ev is not None and ev.ai_status == AiStatus.PENDING:
        ev.ai_status = AiStatus.FAILED
        ev.ai_notes = f"Evaluación IA no disponible: {reason}"[:500]

