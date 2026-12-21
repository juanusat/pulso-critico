"""Siembra masiva (`--mode=stress`): miles de incidentes y duplicados generados dentro de la base de datos.

Todo el trabajo pesado es SQL por conjuntos (`INSERT ... SELECT`) con puntos aleatorios *dentro* de los
polígonos reales de distritos (`ST_GeneratePoints`): evita millones de viajes cliente-servidor.
"""
import asyncio
import time
from dataclasses import dataclass

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import storage
from app.scripts.seed_data import load_photo, render_scene
from app.services.image_service import process_image

STRESS_PREFIX = "PS-"
PER_DISTRICT = 12
# prefijo de archivo en fotos_kiro -> tipo de infraestructura
INFRA_BY_PHOTO = {
    "puente": "puente", "carretera": "via", "poste": "poste_electrico",
    "colegio": "colegio", "drenaje": "drenaje", "edificacion": "edificacion",
}
PRIORITY_DEPARTMENTS = ("14%", "20%", "13%", "15%")   # Lambayeque, Piura, La Libertad, Lima


@dataclass
class StressResult:
    incidents: int
    duplicates: int
    seconds: float


async def upload_samples() -> list[tuple[str, str, str]]:
    """Sube (una sola vez) las fotos de muestra y devuelve (tipo, clave, phash)."""
    samples: list[tuple[str, str, str]] = []
    for photo_kind, infra in INFRA_BY_PHOTO.items():
        for number in range(1, 5):
            raw = load_photo(photo_kind, number) or render_scene(hash(photo_kind) % 1000, 1.0 + number, number)
            image = process_image(raw)
            key = f"stress/{photo_kind}-{number}.webp"
            await storage.upload_bytes(key, image.data)
            samples.append((infra, key, image.phash))
    return samples


async def count_stress(session: AsyncSession) -> int:
    return int((await session.execute(
        text("SELECT count(*) FROM incidents WHERE tracking_code LIKE :p"), {"p": f"{STRESS_PREFIX}%"})).scalar_one())


async def delete_stress(session: AsyncSession) -> int:
    result = await session.execute(text("DELETE FROM incidents WHERE tracking_code LIKE :p"), {"p": f"{STRESS_PREFIX}%"})
    return int(result.rowcount or 0)  # type: ignore[attr-defined]


_INSERT_INCIDENTS = """
WITH picked AS (
  SELECT code, name, prov_name, dep_name, geom FROM ubigeos
  WHERE level = 'DIST'
  ORDER BY (code LIKE ANY(CAST(:priority AS text[]))) DESC, md5(code)
  LIMIT :districts
), pts AS (
  SELECT p.code, p.name, p.prov_name, p.dep_name, (ST_Dump(ST_GeneratePoints(p.geom, :per))).geom AS geom
  FROM picked p
), numbered AS (
  SELECT row_number() OVER () AS n, * FROM pts
), gen AS (
  SELECT n, code, name, prov_name, dep_name, geom,
         round((1 + random() * 4) * 5) / 5 AS urg, random() AS r_status, random() AS r_trend,
         (ARRAY['puente','via','poste_electrico','colegio','drenaje','edificacion'])[1 + floor(random() * 6)::int] AS infra,
         random() * 72 AS age_h
  FROM numbered WHERE n <= :count
)
INSERT INTO incidents (id, tracking_code, place_label, ubigeo_code, geom, infrastructure_type, status, current_urgency,
                       trend, priority_index, confirmations_count, last_ai_eval_at, ai_summary, semaphore,
                       recommended_action, created_at, updated_at)
SELECT gen_random_uuid(), :prefix || lpad(n::text, 6, '0'),
       'Sector próximo en ' || name || ', ' || coalesce(prov_name, '') || ', ' || dep_name,
       code, ST_SetSRID(geom, 4326), infra,
       CASE WHEN r_status < .55 THEN 'REPORTADO' WHEN r_status < .75 THEN 'VERIFICADO' WHEN r_status < .90 THEN 'EN_REPARACION'
            WHEN r_status < .97 THEN 'RESUELTO' ELSE 'DESCARTADO' END::incident_status,
       urg,
       CASE WHEN r_trend < .35 THEN 'EMPEORANDO' WHEN r_trend < .75 THEN 'ESTABLE' ELSE 'MEJORANDO' END::incident_trend,
       0, 1, now() - make_interval(hours => age_h::int) + interval '2 minutes',
       'Evaluación simulada (modo stress).',
       CASE WHEN urg < 3 THEN 'TRANSITABLE' WHEN urg < 4 THEN 'RESTRINGIDO' ELSE 'CIERRE_TOTAL' END,
       'Inspección técnica y señalización preventiva.',
       now() - make_interval(hours => age_h::int), now() - make_interval(hours => age_h::int)
FROM gen
"""

_INSERT_EVIDENCES = """
INSERT INTO evidences (id, incident_id, source_type, minio_key, phash, captured_at, is_duplicate, ai_triggered,
                       ai_job_type, ai_status, score_assigned, model_used, created_at)
SELECT gen_random_uuid(), i.id, 'CITIZEN', s.key, s.phash, i.created_at, false, true, 'INITIAL', 'COMPLETED',
       i.current_urgency, 'mock-v1', i.created_at
FROM incidents i
CROSS JOIN LATERAL (SELECT key, phash FROM _stress_samples x WHERE x.infra = i.infrastructure_type
                    ORDER BY random() LIMIT 1) s
WHERE i.tracking_code LIKE :like
"""

_LINK_BASELINE = """
UPDATE incidents i SET last_ai_evidence_id = e.id
FROM evidences e WHERE e.incident_id = i.id AND NOT e.is_duplicate AND i.tracking_code LIKE :like
"""

_INSERT_EVENTS = """
INSERT INTO incident_events (id, incident_id, event_type, to_status, notes, created_at)
SELECT gen_random_uuid(), id, 'CREATED', 'REPORTADO', 'Reporte generado por el modo stress.', created_at
FROM incidents WHERE tracking_code LIKE :like
"""

# Ráfagas de duplicados espaciales: cada duplicado cae sobre un incidente al azar (con repetición),
# por lo que algunos incidentes reciben varias confirmaciones seguidas.
_INSERT_DUPLICATES = """
WITH base AS (
  SELECT array_agg(id ORDER BY id) AS ids FROM incidents WHERE tracking_code LIKE :like
), picks AS (
  SELECT (b.ids)[1 + floor(random() * cardinality(b.ids))::int] AS incident_id
  FROM base b, generate_series(1, :duplicates)
)
INSERT INTO evidences (id, incident_id, source_type, minio_key, phash, captured_at, is_duplicate, ai_triggered,
                       ai_status, created_at)
SELECT gen_random_uuid(), p.incident_id, 'CITIZEN', e.minio_key, e.phash,
       e.captured_at + make_interval(mins => 1 + floor(random() * 40)::int), true, false, 'SKIPPED',
       e.captured_at + make_interval(mins => 1 + floor(random() * 40)::int)
FROM picks p JOIN evidences e ON e.incident_id = p.incident_id AND NOT e.is_duplicate
"""

_RECALCULATE = """
UPDATE incidents i SET
  confirmations_count = 1 + coalesce(d.n, 0),
  priority_index = least(9999, greatest(0,
      i.current_urgency * 18 + least(25, (1 + coalesce(d.n, 0)) * 2.5)
      + CASE i.trend WHEN 'EMPEORANDO' THEN 15 WHEN 'MEJORANDO' THEN -5 ELSE 0 END))
FROM incidents j LEFT JOIN (
  SELECT incident_id, count(*) AS n FROM evidences WHERE is_duplicate GROUP BY incident_id) d ON d.incident_id = j.id
WHERE i.id = j.id AND i.tracking_code LIKE :like
"""


async def generate(session: AsyncSession, count: int, duplicates: int) -> StressResult:
    """Inserta `count` incidentes y `duplicates` confirmaciones duplicadas. Devuelve el tiempo del SQL."""
    samples = await upload_samples()
    like = f"{STRESS_PREFIX}%"
    started = time.perf_counter()
    await session.execute(text(
        "CREATE TEMP TABLE _stress_samples (infra text, key text, phash text) ON COMMIT DROP"))
    await session.execute(text("INSERT INTO _stress_samples VALUES (:i, :k, :p)"),
                          [{"i": i, "k": k, "p": p} for i, k, p in samples])
    districts = -(-count // PER_DISTRICT)
    await session.execute(text(_INSERT_INCIDENTS), {
        "priority": list(PRIORITY_DEPARTMENTS), "districts": districts, "per": PER_DISTRICT,
        "count": count, "prefix": STRESS_PREFIX})
    await session.execute(text(_INSERT_EVIDENCES), {"like": like})
    await session.execute(text(_LINK_BASELINE), {"like": like})
    await session.execute(text(_INSERT_EVENTS), {"like": like})
    await session.execute(text(_INSERT_DUPLICATES), {"like": like, "duplicates": duplicates})
    await session.execute(text(_RECALCULATE), {"like": like})
    await session.commit()
    elapsed = time.perf_counter() - started
    inserted = await count_stress(session)
    dups = int((await session.execute(text(
        "SELECT count(*) FROM evidences e JOIN incidents i ON i.id = e.incident_id "
        "WHERE e.is_duplicate AND i.tracking_code LIKE :like"), {"like": like})).scalar_one())
    await session.execute(text("ANALYZE incidents"))
    await session.execute(text("ANALYZE evidences"))
    await session.commit()
    return StressResult(inserted, dups, elapsed)


async def prepare_queue_jobs(session: AsyncSession, n: int) -> list[str]:
    """Deja `n` incidentes stress como "pendientes de evaluar" y devuelve los ids de sus evidencias."""
    rows = (await session.execute(text(
        "SELECT e.id FROM evidences e JOIN incidents i ON i.id = e.incident_id "
        "WHERE i.tracking_code LIKE :like AND NOT e.is_duplicate AND e.ai_status = 'COMPLETED' "
        "ORDER BY md5(e.id::text) LIMIT :n"), {"like": f"{STRESS_PREFIX}%", "n": n})).all()
    ids = [str(r[0]) for r in rows]
    if ids:
        await session.execute(text(
            "UPDATE evidences SET ai_status = 'PENDING', score_assigned = NULL, model_used = NULL "
            "WHERE id = ANY(CAST(:ids AS uuid[]))"), {"ids": ids})
        await session.commit()
    return ids


async def pending_stress(session: AsyncSession) -> int:
    return int((await session.execute(text(
        "SELECT count(*) FROM evidences e JOIN incidents i ON i.id = e.incident_id "
        "WHERE i.tracking_code LIKE :like AND e.ai_status = 'PENDING'"), {"like": f"{STRESS_PREFIX}%"})).scalar_one())


async def wait_for_queue(session_factory, total: int, timeout_s: float) -> tuple[int, float]:  # type: ignore[no-untyped-def]
    """Sondea hasta que el worker procese los trabajos. Devuelve (procesados, segundos)."""
    started = time.perf_counter()
    done = 0
    while time.perf_counter() - started < timeout_s:
        async with session_factory() as session:
            pending = await pending_stress(session)
        done = total - pending
        print(f"\r[stress] cola: {done}/{total} procesados ({done / max(time.perf_counter() - started, 0.001):.1f}/s)", end="", flush=True)
        if pending == 0:
            break
        await asyncio.sleep(1)
    print()
    return done, time.perf_counter() - started



