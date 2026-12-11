"""Contratos estrictos de la salida de IA. Todo puntaje se normaliza a 1.0-5.0 (salto 0.2)."""
from decimal import Decimal
from typing import Annotated, Any, Literal, get_args

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from app.services.priority import is_valid_urgency, normalize_urgency

InfrastructureType = Literal[
    "puente", "via", "poste_electrico", "colegio", "drenaje", "edificacion", "otro"]
Semaphore = Literal["TRANSITABLE", "RESTRINGIDO", "CIERRE_TOTAL"]
TrendLabel = Literal["EMPEORANDO", "ESTABLE", "MEJORANDO"]

_INFRA_ALIASES = {
    "carretera": "via", "calle": "via", "pista": "via", "camino": "via", "vía": "via",
    "red_electrica": "poste_electrico", "red_eléctrica": "poste_electrico", "poste": "poste_electrico",
    "electrico": "poste_electrico", "cableado": "poste_electrico",
    "salud": "edificacion", "hospital": "edificacion", "vivienda": "edificacion", "edificio": "edificacion",
    "alcantarillado": "drenaje", "desague": "drenaje", "desagüe": "drenaje", "agua": "drenaje",
    "escuela": "colegio", "colegios": "colegio",
}


def _clean_infra(value: Any) -> Any:
    if isinstance(value, str):
        v = value.strip().lower().replace(" ", "_")
        v = _INFRA_ALIASES.get(v, v)
        return v if v in get_args(InfrastructureType) else "otro"
    return "otro"


def _clean_urgency(value: Any) -> Any:
    """Acepta números o textos ("3,6") y los lleva a la escala oficial."""
    if isinstance(value, str):
        value = value.strip().replace(",", ".")
    try:
        return normalize_urgency(value)
    except Exception as exc:  # noqa: BLE001
        raise ValueError("urgency_score no es un número válido") from exc


def _clean_text_list(value: Any) -> Any:
    if value is None:
        return []
    if isinstance(value, str):
        return [value]
    if isinstance(value, list):
        return [str(v).strip()[:120] for v in value if str(v).strip()][:8]
    return []


def semaphore_for(urgency: Decimal) -> Semaphore:
    return "TRANSITABLE" if urgency < Decimal("3.0") else "RESTRINGIDO" if urgency < Decimal("4.0") \
        else "CIERRE_TOTAL"


UrgencyScore = Annotated[Decimal, BeforeValidator(_clean_urgency)]


class _AssessmentBase(BaseModel):
    model_config = ConfigDict(extra="ignore")

    urgency_score: UrgencyScore
    semaphore: Semaphore | None = None
    recommended_action: str = Field(min_length=1, max_length=500)
    confidence: float = Field(default=0.5, ge=0.0, le=1.0)
    resources: Annotated[list[str], BeforeValidator(_clean_text_list)] = Field(default_factory=list)
    secondary_risks: Annotated[list[str], BeforeValidator(_clean_text_list)] = Field(default_factory=list)

    @field_validator("urgency_score")
    @classmethod
    def _on_scale(cls, v: Decimal) -> Decimal:
        if not is_valid_urgency(v):  # defensa adicional: nunca debería ocurrir tras normalizar
            raise ValueError("urgency_score fuera de la escala 1.0-5.0 con salto 0.2")
        return v

    @field_validator("confidence", mode="before")
    @classmethod
    def _clamp_confidence(cls, v: Any) -> Any:
        try:
            return max(0.0, min(1.0, float(v)))
        except (TypeError, ValueError):
            return 0.5

    @model_validator(mode="after")
    def _default_semaphore(self) -> "_AssessmentBase":
        if self.semaphore is None:
            self.semaphore = semaphore_for(self.urgency_score)
        return self


class InitialAssessmentResult(_AssessmentBase):
    infrastructure_type: Annotated[InfrastructureType, BeforeValidator(_clean_infra)] = "otro"
    summary: str = Field(min_length=1, max_length=800)


class EvolutionAssessmentResult(_AssessmentBase):
    trend: TrendLabel | None = None   # orientativo: la tendencia final se deriva del delta numérico
    evolution_notes: str = Field(min_length=1, max_length=800)
    delta: float | None = None        # idem: se recalcula con los puntajes normalizados

