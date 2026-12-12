"""Escala de urgencia 1.0-5.0 (salto 0.2) e índice de prioridad determinístico."""
from decimal import ROUND_HALF_UP, Decimal

from app.db.models import Trend

URGENCY_MIN = Decimal("1.0")
URGENCY_MAX = Decimal("5.0")
VITAL_CORRIDOR_MIN_URGENCY = Decimal("4.0")
VITAL_CORRIDOR_INFRA_TYPES = frozenset({"puente", "via"})
VITAL_CORRIDOR_MAX_BONUS = Decimal("25.0")
_FIVE = Decimal(5)

_TREND_BONUS = {
    Trend.EMPEORANDO: Decimal("15.0"),
    Trend.ESTABLE: Decimal("0.0"),
    Trend.INICIAL: Decimal("0.0"),
    Trend.MEJORANDO: Decimal("-5.0"),
}


def normalize_urgency(raw: float | int | str | Decimal) -> Decimal:
    """`clamp(round(raw * 5) / 5, 1.0, 5.0)`, con redondeo half-up para ser reproducible."""
    value = Decimal(str(raw))
    if not value.is_finite():
        raise ValueError("La urgencia debe ser un número finito.")
    clamped = max(URGENCY_MIN, min(URGENCY_MAX, value))
    stepped = (clamped * _FIVE).quantize(Decimal(1), rounding=ROUND_HALF_UP) / _FIVE
    return stepped.quantize(Decimal("0.1"))


def is_valid_urgency(value: Decimal | float) -> bool:
    return normalize_urgency(value) == Decimal(str(value)).quantize(Decimal("0.1"))


def poi_bonus(impact_weight: int | None, distance_m: float | None) -> Decimal:
    if impact_weight is None or distance_m is None or distance_m > 500:
        return Decimal(0)
    weight = Decimal(min(impact_weight, 25))
    return weight if distance_m <= 150 else weight * Decimal("0.5")


def is_vital_corridor_candidate(
    infrastructure_type: str | None,
    urgency: Decimal | float | None,
) -> bool:
    """Puentes o vías principales con urgencia crítica (>= 4.0) activan evaluación de corredor vital."""
    if not infrastructure_type or urgency is None:
        return False
    return (
        infrastructure_type.lower() in VITAL_CORRIDOR_INFRA_TYPES
        and Decimal(str(urgency)) >= VITAL_CORRIDOR_MIN_URGENCY
    )


def vital_corridor_bonus(
    infrastructure_type: str | None,
    urgency: Decimal | float | None,
    affected_services_count: int,
) -> Decimal:
    """Bono por 'Corredor vital interrumpido' (10 + 3 * servicios esenciales en 2 km, máx. 25)."""
    if affected_services_count <= 0 or not is_vital_corridor_candidate(infrastructure_type, urgency):
        return Decimal(0)
    return min(VITAL_CORRIDOR_MAX_BONUS, Decimal("10.0") + Decimal(affected_services_count) * Decimal("3.0"))


def compute_priority_index(
    urgency: Decimal | float | None,
    confirmations: int,
    trend: Trend,
    poi_weight: int | None = None,
    poi_distance_m: float | None = None,
    corridor_bonus: Decimal | float = Decimal(0),
) -> Decimal:
    """urgencia*18 + bono POI + min(25, confirmaciones*2.5) + bono de tendencia + bono corredor vital."""
    score = Decimal(str(urgency)) if urgency is not None else Decimal(0)
    confirm = min(Decimal(25), Decimal(confirmations) * Decimal("2.5"))
    corridor = max(Decimal(0), Decimal(str(corridor_bonus)))
    total = score * 18 + poi_bonus(poi_weight, poi_distance_m) + confirm + _TREND_BONUS[trend] + corridor
    return max(Decimal(0), total).quantize(Decimal("0.01"))

