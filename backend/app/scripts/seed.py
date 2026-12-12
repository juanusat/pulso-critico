"""Semilla de Pulso Crítico.

    python -m app.scripts.seed --mode=deploy [--refresh-geo] [--reset]
    python -m app.scripts.seed --mode=test   [--reset]
    python -m app.scripts.seed --mode=stress [--trigger-queue=N]   (Fase 7)
"""
import argparse
import asyncio
import json
import os
import random
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import storage
from app.core.config import get_settings
from app.core.security import hash_password
from app.db.models import (
    AiJobType,
    AiStatus,
    EventType,
    Evidence,
    Incident,
    IncidentEvent,
    IncidentStatus,
    OfficialStage,
    Role,
    SourceType,
    SystemSettings,
    Trend,
    User,
)
from app.db.session import SessionLocal, engine
from app.scripts.seed_data import (
    ACTION,
    INFRA_BY_CATEGORY,
    PHOTO_KIND_BY_CATEGORY,
    QUOTAS,
    SCENARIOS,
    SUMMARY,
    load_photo,
    photo_preference,
    render_scene,
    severity_band,
)
from app.services.image_service import build_media_key, hamming_distance, process_image
from app.services.priority import compute_priority_index, normalize_urgency
from app.services.tracking import generate_tracking_code

DEMO_PASSWORD = "PulsoDemo2026!"
DEMO_USERS: tuple[tuple[str, str, str, Role, str | None], ...] = (
    ("nacional@pulsocritico.pe", "Operador Nacional", "INDECI - Centro Nacional", Role.NACIONAL, None),
    ("coer.lambayeque@pulsocritico.pe", "Operador COER Lambayeque", "COER Lambayeque", Role.REGIONAL, "14"),
    ("coer.piura@pulsocritico.pe", "Operador COER Piura", "COER Piura", Role.REGIONAL, "20"),
    ("muni.chiclayo@pulsocritico.pe", "Operador Chiclayo", "Municipalidad Provincial de Chiclayo", Role.LOCAL, "140101"),
    ("muni.jlo@pulsocritico.pe", "Operador JLO", "Municipalidad Distrital de José Leonardo Ortiz", Role.LOCAL, "140105"),
)


def data_dir() -> Path:
    env = os.environ.get("DATA_DIR")
    if env:
        return Path(env)
    return Path("/srv/data") if Path("/srv/data").exists() else Path(__file__).resolve().parents[3] / "data"


# ----------------------------------------------------------------------------- deploy

async def seed_ubigeos(session: AsyncSession, refresh: bool) -> None:
    path = data_dir() / "peru_ubigeos_simplified.geojson"
    if not path.exists():
        raise SystemExit(f"Falta {path}. Ejecute: python -m app.scripts.prepare_peru_geo")
    features = json.loads(path.read_text(encoding="utf-8"))["features"]
    order = {"DEP": 0, "PROV": 1, "DIST": 2}
    features.sort(key=lambda f: (order[f["properties"]["level"]], f["properties"]["code"]))
    conflict = (
        "ON CONFLICT (code) DO UPDATE SET geom = EXCLUDED.geom, name = EXCLUDED.name,"
        " dep_name = EXCLUDED.dep_name, prov_name = EXCLUDED.prov_name, parent_code = EXCLUDED.parent_code"
        if refresh else "ON CONFLICT (code) DO NOTHING"
    )
    sql = text(
        "INSERT INTO ubigeos (code, level, name, parent_code, dep_name, prov_name, geom) VALUES "
        "(:code, CAST(:level AS ubigeo_level), :name, :parent_code, :dep_name, :prov_name, "
        "ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(:geom), 4326))) " + conflict
    )
    before = (await session.execute(text("SELECT count(*) FROM ubigeos"))).scalar_one()
    for level in ("DEP", "PROV", "DIST"):  # por niveles: respeta la FK a parent_code
        rows = [
            {**{k: f["properties"][k] for k in ("code", "level", "name", "parent_code", "dep_name", "prov_name")},
             "geom": json.dumps(f["geometry"])}
            for f in features if f["properties"]["level"] == level
        ]
        for i in range(0, len(rows), 200):
            await session.execute(sql, rows[i:i + 200])
    after = (await session.execute(text("SELECT count(*) FROM ubigeos"))).scalar_one()
    print(f"[deploy] ubigeos: {after} (nuevos: {after - before}{', geometrías refrescadas' if refresh else ''})")


async def seed_pois(session: AsyncSession) -> None:
    path = data_dir() / "peru_critical_pois.json"
    if not path.exists():
        print("[deploy] sin peru_critical_pois.json; se omiten los POIs")
        return
    pois: list[dict[str, Any]] = json.loads(path.read_text(encoding="utf-8"))
    sql = text(
        "INSERT INTO critical_pois (id, name, category, impact_weight, geom) VALUES "
        "(:id, :name, CAST(:category AS poi_category), :w, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)) "
        "ON CONFLICT (id) DO NOTHING"
    )
    rows = [{
        "id": uuid.uuid5(uuid.NAMESPACE_URL, f"{p['category']}|{p['name']}|{p['lat']:.5f}|{p['lng']:.5f}"),
        "name": p["name"][:180], "category": p["category"], "w": p["impact_weight"],
        "lat": p["lat"], "lng": p["lng"],
    } for p in pois]
    for i in range(0, len(rows), 500):
        await session.execute(sql, rows[i:i + 500])
    await session.execute(text(
        "UPDATE critical_pois p SET ubigeo_code = u.code FROM ubigeos u "
        "WHERE p.ubigeo_code IS NULL AND u.level = 'DIST' AND ST_Contains(u.geom, p.geom)"))
    total = (await session.execute(text("SELECT count(*) FROM critical_pois"))).scalar_one()
    print(f"[deploy] critical_pois: {total}")


async def seed_settings_and_admin(session: AsyncSession) -> None:
    await session.execute(text("INSERT INTO system_settings (id) VALUES (1) ON CONFLICT DO NOTHING"))
    s = get_settings()
    if not s.admin_password:
        raise SystemExit("ADMIN_PASSWORD vacío en .env: no se puede crear la cuenta ADMIN.")
    email = s.admin_email.strip().lower()
    if await session.scalar(select(User.id).where(User.email == email)) is None:
        session.add(User(email=email, password_hash=hash_password(s.admin_password),
                         full_name="Administrador del Sistema", entity_name="Pulso Crítico",
                         role=Role.ADMIN))
        print(f"[deploy] cuenta ADMIN creada: {email}")
    else:
        print(f"[deploy] cuenta ADMIN ya existía: {email}")
    # Redis conserva configuración cacheada: se invalida en el siguiente PATCH o a los 60 s.


async def reset_demo_data(session: AsyncSession) -> None:
    keys = (await session.scalars(select(Evidence.minio_key))).all()
    for key in keys:
        try:
            await storage.delete_object(key)
        except Exception:  # noqa: BLE001  (objeto ya inexistente)
            pass
    await session.execute(delete(Incident))  # evidencias y eventos caen en cascada
    demo_emails = [u[0] for u in DEMO_USERS]
    await session.execute(delete(IncidentEvent).where(IncidentEvent.actor_user_id.in_(
        select(User.id).where(User.email.in_(demo_emails)))))
    await session.execute(delete(SystemSettings).where(SystemSettings.updated_by.in_(
        select(User.id).where(User.email.in_(demo_emails)))))
    await session.execute(delete(User).where(User.email.in_(demo_emails)))
    print(f"[reset] incidentes, {len(keys)} imágenes y cuentas demo eliminados")


async def run_deploy(refresh_geo: bool, reset: bool) -> None:
    await storage.ensure_bucket()
    print(f"[deploy] bucket '{get_settings().s3_bucket}' (S3) listo")
    async with SessionLocal() as session:
        if reset:
            await reset_demo_data(session)
        await seed_ubigeos(session, refresh_geo)
        await seed_pois(session)
        await seed_settings_and_admin(session)
        await session.commit()


# ------------------------------------------------------------------------------- test

@dataclass
class Spot:
    poi_name: str
    category: str
    lat: float
    lng: float


async def pick_spots(session: AsyncSession) -> list[Spot]:
    chosen: list[Spot] = []
    used: set[str] = set()
    for prefix, quota in QUOTAS:
        rows = (await session.execute(text(
            "SELECT p.name, p.category::text, ST_Y(p.geom), ST_X(p.geom) FROM critical_pois p "
            "WHERE p.ubigeo_code LIKE :pfx ORDER BY md5(p.id::text)"), {"pfx": f"{prefix}%"})).all()
        got = 0
        for name, cat, lat, lng in rows:
            if got >= quota:
                break
            if f"{name}|{cat}" in used or any(abs(c.lat - lat) < 0.0006 and abs(c.lng - lng) < 0.0006 for c in chosen):
                continue
            chosen.append(Spot(name, cat, lat, lng))
            used.add(f"{name}|{cat}")
            got += 1
        if got < quota:
            print(f"[test] aviso: solo {got}/{quota} POIs en {prefix}")
    return chosen


def trend_from_delta(delta: Decimal) -> Trend:
    return Trend.EMPEORANDO if delta > 0 else Trend.MEJORANDO if delta < 0 else Trend.ESTABLE


async def create_incident(session: AsyncSession, idx: int, spot: Spot, status: str,
                          scores: tuple[float, ...], now: datetime, actors: dict[str, User]) -> bool:
    rng = random.Random(idx)
    lat, lng = spot.lat + 0.00005, spot.lng + 0.00004  # ~7 m del punto de referencia
    row = (await session.execute(text(
        "SELECT u.code, u.name, u.prov_name, u.dep_name FROM ubigeos u "
        "WHERE u.level = 'DIST' AND ST_Contains(u.geom, ST_SetSRID(ST_MakePoint(:lng, :lat), 4326))"),
        {"lat": lat, "lng": lng})).first()
    if row is None:
        return False
    code, dist, prov, dep = row
    poi = (await session.execute(text(
        "SELECT name, impact_weight, ST_Distance(geom::geography, "
        "ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography) FROM critical_pois "
        "ORDER BY geom <-> ST_SetSRID(ST_MakePoint(:lng, :lat), 4326) LIMIT 1"),
        {"lat": lat, "lng": lng})).first()
    if poi is None:
        return False
    poi_name, poi_weight, poi_dist = poi

    infra = INFRA_BY_CATEGORY.get(spot.category, "via")
    gaps = [timedelta(hours=rng.uniform(2.5, 6.0)) for _ in scores[1:]]
    last = now - timedelta(hours=rng.uniform(0.5, 5.0))
    first = last - sum(gaps, timedelta())
    times = [first]
    for g in gaps:
        times.append(times[-1] + g)

    n_dups = max(0, 3 - len(scores)) + (1 if len(scores) < 5 and idx % 3 == 0 else 0)
    n_dups = min(n_dups, 5 - len(scores))
    dup_after = set(rng.sample(range(len(scores)), min(n_dups, len(scores)))) if n_dups <= len(scores) \
        else set(range(len(scores)))
    extra = n_dups - len(dup_after)

    incident = Incident(
        id=uuid.uuid4(), tracking_code=generate_tracking_code(first),
        place_label=f"{spot.poi_name} — {dist}, {prov}, {dep}"[:255], ubigeo_code=code,
        geom=f"SRID=4326;POINT({lng} {lat})", infrastructure_type=infra,
        status=IncidentStatus.REPORTADO, nearest_poi_name=poi_name[:180],
        nearest_poi_distance_m=int(poi_dist), created_at=first, updated_at=first)
    session.add(incident)
    await session.flush()

    events: list[IncidentEvent] = [IncidentEvent(
        incident_id=incident.id, event_type=EventType.CREATED, to_status="REPORTADO",
        notes="Reporte ciudadano inicial.", created_at=first)]
    prev_score: Decimal | None = None
    prev_hash: str | None = None
    last_eval_ev: Evidence | None = None
    confirmations = 0

    photo_kind = PHOTO_KIND_BY_CATEGORY.get(spot.category, "carretera")
    used_numbers: set[int] = set()
    last_raw: bytes | None = None

    def choose_photo(severity: float) -> bytes:
        """Foto real del tipo de infraestructura, distinta (Hamming > 6) de las ya usadas."""
        for number in photo_preference(severity):
            raw = load_photo(photo_kind, number)
            if raw is None or number in used_numbers:
                continue
            if prev_hash is None or hamming_distance(process_image(raw).phash, prev_hash) > 6:
                used_numbers.add(number)
                return raw
        # Sin fotos reales disponibles (o agotadas): escena sintética distinta.
        return bytes(render_scene(idx, severity, len(used_numbers) * 7 + 1))

    async def add_photo(severity: float, when: datetime, raw: bytes | None = None,
                        repaired: bool = False, **kw: Any) -> Evidence:
        nonlocal prev_hash, last_raw
        if repaired:
            raw = render_scene(idx, 1.0, 900, repaired=True)
        elif raw is None:
            raw = choose_photo(severity)
        img = process_image(raw)
        key = build_media_key(when)
        await storage.upload_bytes(key, img.data)
        ev = Evidence(incident_id=incident.id, minio_key=key, phash=img.phash, captured_at=when,
                      created_at=when, **kw)
        session.add(ev)
        await session.flush()
        if not kw.get("is_duplicate") and not repaired:
            prev_hash, last_raw = img.phash, raw
        return ev

    for i, (score, when) in enumerate(zip(scores, times, strict=True)):
        s = normalize_urgency(score)
        job = AiJobType.INITIAL if i == 0 else AiJobType.EVOLUTION
        delta = None if prev_score is None else s - prev_score
        ev = await add_photo(
            float(s), when, ai_triggered=True, ai_job_type=job, ai_status=AiStatus.COMPLETED,
            score_assigned=s, previous_score=prev_score, delta=delta, model_used="seed-demo-v1",
            reporter_note="Daño visible tras las lluvias." if i == 0 else None,
            ai_notes=None if delta is None else
            f"Variación de {delta:+.1f} pts en {(when - times[i - 1]).total_seconds() / 3600:.1f} h.")
        confirmations += 1
        band = severity_band(float(s))
        events.append(IncidentEvent(
            incident_id=incident.id, event_type=EventType.AI_INITIAL if i == 0 else EventType.AI_EVOLUTION,
            notes=f"Urgencia {s}" + ("" if delta is None else f" ({delta:+.1f})"),
            created_at=when + timedelta(minutes=2)))
        incident.current_urgency = s
        incident.trend = Trend.INICIAL if delta is None else trend_from_delta(delta)
        incident.last_ai_eval_at = when + timedelta(minutes=2)
        incident.last_ai_evidence_id = ev.id
        incident.ai_summary = SUMMARY[band].format(tipo=infra.replace("_", " "))
        incident.recommended_action = ACTION[band]
        last_eval_ev, prev_score = ev, s
        if i in dup_after and n_dups > 0:  # confirmación ciudadana casi idéntica, 0 tokens IA
            await add_photo(float(s), when + timedelta(minutes=rng.randint(10, 40)), raw=last_raw,
                            is_duplicate=True, ai_status=AiStatus.SKIPPED)
            confirmations += 1
            n_dups -= 1
    for _ in range(max(0, min(extra, n_dups))):  # duplicados restantes sobre la última foto
        assert last_eval_ev is not None and prev_score is not None
        await add_photo(float(prev_score), times[-1] + timedelta(minutes=50), raw=last_raw,
                        is_duplicate=True, ai_status=AiStatus.SKIPPED)
        confirmations += 1

    # Ciclo de vida operativo
    path = {"REPORTADO": [], "VERIFICADO": ["VERIFICADO"], "EN_REPARACION": ["VERIFICADO", "EN_REPARACION"],
            "RESUELTO": ["VERIFICADO", "EN_REPARACION", "RESUELTO"], "DESCARTADO": ["DESCARTADO"]}[status]
    current, t = "REPORTADO", times[-1] + timedelta(minutes=30)
    actor = actors.get(code[:2]) or actors["nacional"]
    for nxt in path:
        events.append(IncidentEvent(incident_id=incident.id, actor_user_id=actor.id,
                                    event_type=EventType.STATUS_CHANGED, from_status=current, to_status=nxt,
                                    notes="Cambio de estado (datos de demostración).", created_at=t))
        if nxt == "RESUELTO":
            await add_photo(1.0, t, repaired=True, source_type=SourceType.OFFICIAL, uploaded_by=actor.id,
                            official_stage=OfficialStage.REPARACION_COMPLETA, ai_status=AiStatus.SKIPPED)
            events.append(IncidentEvent(incident_id=incident.id, actor_user_id=actor.id,
                                        event_type=EventType.OFFICIAL_PHOTO, created_at=t,
                                        notes="Evidencia de reparación concluida."))
        current, t = nxt, t + timedelta(hours=rng.uniform(3, 20))
    incident.status = IncidentStatus(current)
    incident.confirmations_count = confirmations
    assert incident.current_urgency is not None
    incident.priority_index = compute_priority_index(
        incident.current_urgency, confirmations, incident.trend, poi_weight, poi_dist)
    incident.updated_at = events[-1].created_at
    session.add_all(events)
    return True


async def run_test(reset: bool) -> None:
    await run_deploy(refresh_geo=False, reset=reset)
    async with SessionLocal() as session:
        if (await session.execute(text("SELECT count(*) FROM incidents"))).scalar_one() > 0:
            print("[test] ya hay incidentes; use --reset para regenerarlos")
        else:
            for email, name, entity, role, scope in DEMO_USERS:
                if await session.scalar(select(User.id).where(User.email == email)) is None:
                    session.add(User(email=email, password_hash=hash_password(DEMO_PASSWORD),
                                     full_name=name, entity_name=entity, role=role, ubigeo_scope=scope))
            await session.flush()
            users = {u.email: u for u in (await session.scalars(select(User))).all()}
            actors = {"14": users["coer.lambayeque@pulsocritico.pe"], "20": users["coer.piura@pulsocritico.pe"],
                      "nacional": users["nacional@pulsocritico.pe"]}
            spots = await pick_spots(session)
            now = datetime.now(UTC)
            created = 0
            for idx, (spot, scen) in enumerate(zip(spots, SCENARIOS, strict=False)):
                created += await create_incident(session, idx, spot, scen.status, scen.scores, now, actors)
            await session.commit()
            print(f"[test] incidentes creados: {created}")
    print("\nCuentas demo (contraseña común):", DEMO_PASSWORD)
    for email, _, _, role, scope in DEMO_USERS:
        print(f"  {email:36s} {role.value:9s} {scope or '-'}")
    print(f"  {get_settings().admin_email:36s} ADMIN     - (contraseña en .env)")


async def run_stress(count: int, duplicates: int, reset: bool, trigger_queue: int, allow_live_ai: bool, wait: bool) -> None:
    from arq import create_pool
    from arq.connections import RedisSettings

    from app.scripts import seed_stress as stress

    settings = get_settings()
    if trigger_queue and settings.ai_provider_mode != "mock" and not allow_live_ai:
        raise SystemExit(
            "AI_PROVIDER_MODE no es 'mock': --trigger-queue gastaría cuota real de IA. "
            "Use AI_PROVIDER_MODE=mock (en el worker) o confirme con --allow-live-ai.")
    await run_test(reset=False)
    async with SessionLocal() as session:
        if reset:
            print(f"[stress] eliminados {await stress.delete_stress(session)} incidentes de estrés previos")
            await session.commit()
        existing = await stress.count_stress(session)
        if existing >= count:
            print(f"[stress] ya existen {existing} incidentes de estrés; use --reset para regenerarlos")
        else:
            if existing:
                await stress.delete_stress(session)
                await session.commit()
            result = await stress.generate(session, count, duplicates)
            total = result.incidents + result.duplicates
            print(f"[stress] {result.incidents:,} incidentes + {result.duplicates:,} duplicados "
                  f"({100 * result.duplicates / total:.0f}% de {total:,} reportes) en {result.seconds:.2f} s")
        jobs: list[str] = []
        if trigger_queue:
            jobs = await stress.prepare_queue_jobs(session, trigger_queue)
    if jobs:
        pool = await create_pool(RedisSettings.from_dsn(settings.redis_url))
        try:
            for evidence_id in jobs:
                await pool.enqueue_job("assess_initial", evidence_id, _job_id=f"assess_initial:{evidence_id}")
        finally:
            await pool.aclose()
        print(f"[stress] {len(jobs)} trabajos encolados (modo IA del worker: ver AI_PROVIDER_MODE)")
        if wait:
            done, seconds = await stress.wait_for_queue(SessionLocal, len(jobs), timeout_s=180)
            print(f"[stress] el worker procesó {done}/{len(jobs)} en {seconds:.1f} s ({done / max(seconds, 0.001):.1f} trabajos/s)")


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--mode", choices=("deploy", "test", "stress"), required=True)
    parser.add_argument("--reset", action="store_true", help="borra incidentes, imágenes y cuentas demo")
    parser.add_argument("--refresh-geo", action="store_true", help="actualiza geometrías de ubigeos in situ")
    parser.add_argument("--trigger-queue", type=int, default=0, metavar="N",
                        help="stress: deja N incidentes por evaluar y los encola para el worker")
    parser.add_argument("--count", type=int, default=6000, help="stress: incidentes a generar")
    parser.add_argument("--duplicates", type=int, default=4000, help="stress: confirmaciones duplicadas")
    parser.add_argument("--no-wait", action="store_true", help="stress: no esperar a que el worker termine")
    parser.add_argument("--allow-live-ai", action="store_true", help="stress: permitir --trigger-queue con IA real")
    args = parser.parse_args()
    try:
        if args.mode == "deploy":
            await run_deploy(args.refresh_geo, args.reset)
        elif args.mode == "test":
            await run_test(args.reset)
        else:
            await run_stress(args.count, args.duplicates, args.reset, args.trigger_queue,
                             args.allow_live_ai, not args.no_wait)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())

