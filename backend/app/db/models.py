from __future__ import annotations

import enum
import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from geoalchemy2 import Geometry
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class UbigeoLevel(str, enum.Enum):
    DEP = "DEP"
    PROV = "PROV"
    DIST = "DIST"


class PoiCategory(str, enum.Enum):
    HOSPITAL = "HOSPITAL"
    PUENTE = "PUENTE"
    COLEGIO = "COLEGIO"
    AGUA_SANEAMIENTO = "AGUA_SANEAMIENTO"
    ENERGIA = "ENERGIA"
    VIA_PRINCIPAL = "VIA_PRINCIPAL"
    REFUGIO = "REFUGIO"


class Role(str, enum.Enum):
    ADMIN = "ADMIN"
    NACIONAL = "NACIONAL"
    REGIONAL = "REGIONAL"
    LOCAL = "LOCAL"


class IncidentStatus(str, enum.Enum):
    REPORTADO = "REPORTADO"
    VERIFICADO = "VERIFICADO"
    EN_REPARACION = "EN_REPARACION"
    RESUELTO = "RESUELTO"
    DESCARTADO = "DESCARTADO"


class Trend(str, enum.Enum):
    INICIAL = "INICIAL"
    EMPEORANDO = "EMPEORANDO"
    ESTABLE = "ESTABLE"
    MEJORANDO = "MEJORANDO"


class SourceType(str, enum.Enum):
    CITIZEN = "CITIZEN"
    OFFICIAL = "OFFICIAL"


class OfficialStage(str, enum.Enum):
    VERIFICACION = "VERIFICACION"
    AVANCE = "AVANCE"
    REPARACION_COMPLETA = "REPARACION_COMPLETA"


class AiJobType(str, enum.Enum):
    INITIAL = "INITIAL"
    EVOLUTION = "EVOLUTION"


class AiStatus(str, enum.Enum):
    SKIPPED = "SKIPPED"
    PENDING = "PENDING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"


class EventType(str, enum.Enum):
    CREATED = "CREATED"
    AI_INITIAL = "AI_INITIAL"
    AI_EVOLUTION = "AI_EVOLUTION"
    STATUS_CHANGED = "STATUS_CHANGED"
    OFFICIAL_PHOTO = "OFFICIAL_PHOTO"


def _enum(e: type[enum.Enum], name: str) -> Enum:
    return Enum(e, name=name, native_enum=True)


# La escala de urgencia admite solo 1.0, 1.2, ..., 5.0 (salto 0.2).
def _scale_check(col: str, name: str) -> CheckConstraint:
    return CheckConstraint(
        f"{col} IS NULL OR ({col} BETWEEN 1.0 AND 5.0 AND mod(({col} * 5)::numeric, 1) = 0)",
        name=name,
    )


class Ubigeo(Base):
    __tablename__ = "ubigeos"
    __table_args__ = (
        Index("idx_ubigeos_geom", "geom", postgresql_using="gist"),
        Index("ix_ubigeos_code_pattern", "code", postgresql_ops={"code": "varchar_pattern_ops"}),
    )

    code: Mapped[str] = mapped_column(String(6), primary_key=True)
    level: Mapped[UbigeoLevel] = mapped_column(_enum(UbigeoLevel, "ubigeo_level"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    parent_code: Mapped[str | None] = mapped_column(ForeignKey("ubigeos.code"))
    dep_name: Mapped[str] = mapped_column(String(80))
    prov_name: Mapped[str | None] = mapped_column(String(80))
    geom = mapped_column(Geometry("MULTIPOLYGON", srid=4326, spatial_index=False), nullable=False)


class CriticalPoi(Base):
    __tablename__ = "critical_pois"
    __table_args__ = (
        CheckConstraint("impact_weight BETWEEN 1 AND 25", name="ck_poi_weight"),
        Index("idx_critical_pois_geom", "geom", postgresql_using="gist"),
        Index("idx_critical_pois_geog", text("(geom::geography)"), postgresql_using="gist"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(180))
    category: Mapped[PoiCategory] = mapped_column(_enum(PoiCategory, "poi_category"), index=True)
    impact_weight: Mapped[int] = mapped_column(SmallInteger)
    ubigeo_code: Mapped[str | None] = mapped_column(ForeignKey("ubigeos.code"), index=True)
    geom = mapped_column(Geometry("POINT", srid=4326, spatial_index=False), nullable=False)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(
            "(role IN ('ADMIN','NACIONAL') AND ubigeo_scope IS NULL)"
            " OR (role = 'REGIONAL' AND length(ubigeo_scope) = 2)"
            " OR (role = 'LOCAL' AND length(ubigeo_scope) IN (4, 6))",
            name="ck_user_scope_by_role",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(160), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    full_name: Mapped[str] = mapped_column(String(140))
    entity_name: Mapped[str] = mapped_column(String(160))
    role: Mapped[Role] = mapped_column(_enum(Role, "user_role"), index=True)
    ubigeo_scope: Mapped[str | None] = mapped_column(ForeignKey("ubigeos.code"))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SystemSettings(Base):
    __tablename__ = "system_settings"
    __table_args__ = (
        CheckConstraint("id = 1", name="ck_settings_singleton"),
        CheckConstraint(
            "public_map_max_radius_km BETWEEN 0.5 AND 50.0", name="ck_settings_radius"
        ),
    )

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, server_default=text("1"))
    public_map_enabled: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    public_map_max_radius_km: Mapped[Decimal] = mapped_column(
        Numeric(4, 1), server_default=text("5.0")
    )
    dedup_radius_m: Mapped[int] = mapped_column(Integer, server_default=text("35"))
    evolution_min_hours: Mapped[Decimal] = mapped_column(Numeric(4, 1), server_default=text("2.0"))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Incident(Base):
    __tablename__ = "incidents"
    __table_args__ = (
        _scale_check("current_urgency", "ck_incident_urgency_scale"),
        Index("ix_incidents_priority_index_desc", text("priority_index DESC")),
        Index("idx_incidents_geom", "geom", postgresql_using="gist"),
        Index("idx_incidents_geog", text("(geom::geography)"), postgresql_using="gist"),
        # LIKE '14%' (filtro jurisdiccional) solo usa índice btree con operadores de patrón en collation no-C.
        Index("ix_incidents_ubigeo_pattern", "ubigeo_code", postgresql_ops={"ubigeo_code": "varchar_pattern_ops"}),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    tracking_code: Mapped[str] = mapped_column(String(16), unique=True)
    place_label: Mapped[str] = mapped_column(String(255))
    ubigeo_code: Mapped[str] = mapped_column(ForeignKey("ubigeos.code"), index=True)
    geom = mapped_column(Geometry("POINT", srid=4326, spatial_index=False), nullable=False)
    infrastructure_type: Mapped[str] = mapped_column(String(40), server_default="pendiente")
    status: Mapped[IncidentStatus] = mapped_column(
        _enum(IncidentStatus, "incident_status"),
        server_default=IncidentStatus.REPORTADO.value,
        index=True,
    )
    current_urgency: Mapped[Decimal | None] = mapped_column(Numeric(2, 1))
    trend: Mapped[Trend] = mapped_column(_enum(Trend, "incident_trend"), server_default="INICIAL")
    priority_index: Mapped[Decimal] = mapped_column(Numeric(6, 2), server_default=text("0"))
    confirmations_count: Mapped[int] = mapped_column(Integer, server_default=text("1"))
    nearest_poi_name: Mapped[str | None] = mapped_column(String(180))
    nearest_poi_distance_m: Mapped[int | None] = mapped_column(Integer)
    last_ai_eval_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_ai_evidence_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    ai_summary: Mapped[str | None] = mapped_column(Text)
    semaphore: Mapped[str | None] = mapped_column(String(20))
    ai_details: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    recommended_action: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Evidence(Base):
    __tablename__ = "evidences"
    __table_args__ = (
        _scale_check("score_assigned", "ck_evidence_score_scale"),
        _scale_check("previous_score", "ck_evidence_prev_scale"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    incident_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("incidents.id", ondelete="CASCADE"), index=True
    )
    source_type: Mapped[SourceType] = mapped_column(
        _enum(SourceType, "evidence_source"), server_default="CITIZEN"
    )
    official_stage: Mapped[OfficialStage | None] = mapped_column(
        _enum(OfficialStage, "official_stage")
    )
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    minio_key: Mapped[str] = mapped_column(String(255))
    phash: Mapped[str] = mapped_column(String(16))
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    reporter_note: Mapped[str | None] = mapped_column(String(300))
    is_duplicate: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    ai_triggered: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    ai_job_type: Mapped[AiJobType | None] = mapped_column(_enum(AiJobType, "ai_job_type"))
    ai_status: Mapped[AiStatus] = mapped_column(
        _enum(AiStatus, "ai_status"), server_default="SKIPPED"
    )
    score_assigned: Mapped[Decimal | None] = mapped_column(Numeric(2, 1))
    previous_score: Mapped[Decimal | None] = mapped_column(Numeric(2, 1))
    delta: Mapped[Decimal | None] = mapped_column(Numeric(2, 1))
    ai_notes: Mapped[str | None] = mapped_column(Text)
    model_used: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class IncidentEvent(Base):
    __tablename__ = "incident_events"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    incident_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("incidents.id", ondelete="CASCADE"), index=True
    )
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    event_type: Mapped[EventType] = mapped_column(_enum(EventType, "event_type"))
    from_status: Mapped[str | None] = mapped_column(String(20))
    to_status: Mapped[str | None] = mapped_column(String(20))
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class GeocodeCache(Base):
    __tablename__ = "geocode_cache"

    coord_key: Mapped[str] = mapped_column(String(32), primary_key=True)
    place_label: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

