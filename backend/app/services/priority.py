"""Escala de urgencia 1.0-5.0 (salto 0.2) e índice de prioridad determinístico."""
from decimal import ROUND_HALF_UP, Decimal

from app.db.models import Trend

URGENCY_MIN = Decimal("1.0")
URGENCY_MAX = Decimal("5.0")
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


def compute_priority_index(
    urgency: Decimal | float | None,
    confirmations: int,
    trend: Trend,
    poi_weight: int | None = None,
    poi_distance_m: float | None = None,
) -> Decimal:
    """urgencia*18 + bono POI + min(25, confirmaciones*2.5) + bono de tendencia."""
    score = Decimal(str(urgency)) if urgency is not None else Decimal(0)
    confirm = min(Decimal(25), Decimal(confirmations) * Decimal("2.5"))
    total = score * 18 + poi_bonus(poi_weight, poi_distance_m) + confirm + _TREND_BONUS[trend]
    return max(Decimal(0), total).quantize(Decimal("0.01"))

