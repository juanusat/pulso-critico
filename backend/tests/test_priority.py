from decimal import Decimal

import pytest

from app.db.models import Trend
from app.services.priority import (
    compute_priority_index,
    is_valid_urgency,
    is_vital_corridor_candidate,
    normalize_urgency,
    poi_bonus,
    vital_corridor_bonus,
)

VALID = [Decimal(f"{v / 5:.1f}") for v in range(5, 26)]  # 1.0, 1.2, ..., 5.0


def test_hay_21_niveles_validos():
    assert len(VALID) == 21 and VALID[0] == Decimal("1.0") and VALID[-1] == Decimal("5.0")


@pytest.mark.parametrize(("raw", "expected"), [
    (0, "1.0"), (-3, "1.0"), (1.0, "1.0"), (1.09, "1.0"), (1.1, "1.2"), (2.3, "2.4"),
    (2.5, "2.6"), (3.7, "3.8"), (4.99, "5.0"), (5, "5.0"), (9.9, "5.0"), ("3.14", "3.2"),
])
def test_normaliza_a_salto_de_0_2(raw, expected):
    assert normalize_urgency(raw) == Decimal(expected)


def test_todo_valor_normalizado_pertenece_al_conjunto():
    for i in range(-50, 700):
        assert normalize_urgency(i / 100) in VALID


@pytest.mark.parametrize("bad", [float("nan"), float("inf")])
def test_rechaza_valores_no_finitos(bad):
    with pytest.raises(ValueError):
        normalize_urgency(bad)


def test_is_valid_urgency():
    assert is_valid_urgency(Decimal("3.4"))
    assert not is_valid_urgency(Decimal("3.5"))


def test_bono_poi_por_distancia():
    assert poi_bonus(25, 100) == 25
    assert poi_bonus(20, 300) == 10
    assert poi_bonus(20, 600) == 0
    assert poi_bonus(None, None) == 0


def test_indice_de_prioridad():
    # 4.2*18 + 25 + min(25, 3*2.5) + 15
    assert compute_priority_index(Decimal("4.2"), 3, Trend.EMPEORANDO, 25, 80) == Decimal("123.10")
    # el aporte de confirmaciones se topa en 25
    assert compute_priority_index(Decimal("1.0"), 50, Trend.INICIAL) == Decimal("43.00")
    # mejorando resta, nunca negativo
    assert compute_priority_index(None, 0, Trend.MEJORANDO) == Decimal("0.00")
    # corredor vital interrumpido suma bono determinístico
    assert compute_priority_index(Decimal("4.2"), 3, Trend.EMPEORANDO, 25, 80, corridor_bonus=Decimal("16.0")) == Decimal("139.10")


def test_corredor_vital_candidato_y_bono():
    assert is_vital_corridor_candidate("puente", Decimal("4.0"))
    assert is_vital_corridor_candidate("via", Decimal("4.8"))
    assert not is_vital_corridor_candidate("puente", Decimal("3.8"))
    assert not is_vital_corridor_candidate("colegio", Decimal("5.0"))
    assert not is_vital_corridor_candidate("via", None)

    assert vital_corridor_bonus("puente", Decimal("4.4"), 0) == Decimal("0")
    assert vital_corridor_bonus("puente", Decimal("3.8"), 4) == Decimal("0")
    assert vital_corridor_bonus("puente", Decimal("4.0"), 1) == Decimal("13.0")
    assert vital_corridor_bonus("via", Decimal("4.6"), 3) == Decimal("19.0")
    assert vital_corridor_bonus("puente", Decimal("5.0"), 9) == Decimal("25.0")

