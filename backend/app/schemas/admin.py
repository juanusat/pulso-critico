import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.db.models import Role, UbigeoLevel

Email = Annotated[
    str,
    StringConstraints(strip_whitespace=True, to_lower=True, max_length=160,
                      pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$"),
]


class PublicConfig(BaseModel):
    public_map_enabled: bool
    public_map_max_radius_km: float


class SettingsOut(PublicConfig):
    dedup_radius_m: int
    evolution_min_hours: float
    updated_at: datetime | None = None


class SettingsPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    public_map_enabled: bool | None = None
    public_map_max_radius_km: float | None = Field(default=None, ge=0.5, le=50.0)
    dedup_radius_m: int | None = Field(default=None, ge=5, le=500)
    evolution_min_hours: float | None = Field(default=None, ge=0.1, le=72.0)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    full_name: str
    entity_name: str
    role: Role
    ubigeo_scope: str | None
    ubigeo_scope_name: str | None = None
    is_active: bool
    created_at: datetime


def check_scope(role: Role | None, scope: str | None) -> None:
    if role is None:
        return
    if role in (Role.ADMIN, Role.NACIONAL):
        if scope:
            raise ValueError("Los roles ADMIN y NACIONAL no llevan jurisdicción.")
    elif role is Role.REGIONAL:
        if not scope or len(scope) != 2 or not scope.isdigit():
            raise ValueError("REGIONAL requiere un UBIGEO de departamento (2 dígitos).")
    elif not scope or len(scope) not in (4, 6) or not scope.isdigit():
        raise ValueError("LOCAL requiere un UBIGEO de provincia (4) o distrito (6 dígitos).")


class UserCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: Email
    password: str = Field(min_length=10, max_length=128)
    full_name: str = Field(min_length=2, max_length=140)
    entity_name: str = Field(min_length=2, max_length=160)
    role: Role
    ubigeo_scope: str | None = None

    @model_validator(mode="after")
    def _scope(self) -> "UserCreate":
        check_scope(self.role, self.ubigeo_scope)
        return self


class UserPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    password: str | None = Field(default=None, min_length=10, max_length=128)
    full_name: str | None = Field(default=None, min_length=2, max_length=140)
    entity_name: str | None = Field(default=None, min_length=2, max_length=160)
    role: Role | None = None
    ubigeo_scope: str | None = None
    is_active: bool | None = None


class UbigeoOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    code: str
    level: UbigeoLevel
    name: str
    dep_name: str
    prov_name: str | None





class AiUsage(BaseModel):
    by_provider: dict[str, int]
    failures: dict[str, int]
    paid_calls_today: int
    paid_calls_limit: int


class Metrics(BaseModel):
    incidents_total: int
    incidents_by_status: dict[str, int]
    evidences_total: int
    duplicates_total: int
    duplicates_pct: float
    ai_calls_avoided: int
    ai_completed: int
    ai_pending: int
    ai_failed: int
    queue_pending: int
    ai_today: AiUsage
