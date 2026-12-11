import io
import uuid
from datetime import UTC, datetime, timedelta

import pytest
import redis.asyncio as aioredis
from httpx import AsyncClient
from PIL import Image, ImageChops, ImageDraw
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user  # noqa: F401
from app.core import storage
from app.core.config import get_settings
from app.core.queue import get_queue
from app.core.security import create_token
from app.db.models import (
    AiJobType,
    AiStatus,
    CriticalPoi,
    Evidence,
    Incident,
    IncidentStatus,
    PoiCategory,
    Role,
)
from app.main import app
from app.services.image_service import hamming_distance, process_image
from tests.conftest import make_user

LAT, LNG = -6.765, -79.845          # dentro del distrito 140101 de la fixture `territory`
M20 = 0.00018                        # ~20 m en latitud
M50 = 0.00045                        # ~50 m


def photo(kind: int) -> bytes:
    """Tres fotos visualmente distintas entre sí (Hamming > 6)."""
    base = Image.linear_gradient("L").resize((1200, 900))
    if kind == 0:
        img = Image.merge("RGB", (base, ImageChops.invert(base), base.rotate(90)))
        ImageDraw.Draw(img).ellipse((200, 200, 600, 500), fill=(250, 250, 30))
    elif kind == 1:
        img = Image.merge("RGB", (ImageChops.invert(base), base, base))
        ImageDraw.Draw(img).rectangle((600, 450, 1100, 850), fill=(10, 10, 10))
    else:
        img = Image.merge("RGB", (base.rotate(180), base.rotate(90), ImageChops.invert(base)))
        ImageDraw.Draw(img).ellipse((700, 50, 1150, 400), fill=(0, 0, 0))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return buf.getvalue()


class FakeQueue:
    def __init__(self) -> None:
        self.jobs: list[tuple[str, tuple[str, ...]]] = []

    async def enqueue(self, function: str, *args: str) -> None:
        self.jobs.append((function, args))


@pytest.fixture
def queue():
    q = FakeQueue()
    app.dependency_overrides[get_queue] = lambda: q
    return q


@pytest.fixture
def uploads(monkeypatch):
    keys: list[str] = []

    async def fake_upload(key: str, data: bytes, content_type: str = "image/webp") -> None:
        keys.append(key)

    monkeypatch.setattr(storage, "upload_bytes", fake_upload)
    return keys


@pytest.fixture
async def ip():
    """IP única por test + limpieza de claves de Redis que comparten las pruebas."""
    address = f"203.0.113.{uuid.uuid4().int % 250 + 1}"
    r = aioredis.from_url(get_settings().redis_url)
    await r.delete("system_settings", f"rl:reports:{address}")
    yield address
    await r.delete("system_settings", f"rl:reports:{address}")
    await r.aclose()


@pytest.fixture
async def world(session: AsyncSession, territory):
    await session.execute(delete(Incident))      # parte sin incidentes previos
    session.add(CriticalPoi(name="Puente Test", category=PoiCategory.PUENTE, impact_weight=20,
                            ubigeo_code="140101", geom=f"SRID=4326;POINT({LNG} {LAT})"))
    await session.flush()


async def send(client: AsyncClient, ip: str, kind: int = 0, dlat: float = 0.0, **extra):
    data = {"lat": str(LAT + dlat), "lng": str(LNG), **{k: str(v) for k, v in extra.items()}}
    return await client.post("/api/public/reports", data=data,
                             files={"photo": ("f.jpg", photo(kind), "image/jpeg")},
                             headers={"CF-Connecting-IP": ip})


async def mark_evaluated(session: AsyncSession, last_eval: datetime) -> tuple[Incident, Evidence]:
    """Simula que la IA ya evaluó la primera foto en `last_eval`."""
    inc = await only_incident(session)
    ev0 = (await session.scalars(select(Evidence))).one()
    ev0.ai_status = AiStatus.COMPLETED
    inc.last_ai_eval_at = last_eval
    inc.last_ai_evidence_id = ev0.id
    await session.flush()
    return inc, ev0


async def only_incident(session: AsyncSession) -> Incident:
    return (await session.scalars(select(Incident).where(Incident.ubigeo_code == "140101"))).one()


def test_las_tres_fotos_son_distintas():
    hashes = [process_image(photo(k)).phash for k in range(3)]
    assert all(hamming_distance(a, b) > 6 for i, a in enumerate(hashes) for b in hashes[i + 1:])


async def test_rama_a_incidente_nuevo(client, session, world, queue, uploads, ip):
    r = await send(client, ip, 0, reporter_note="Puente agrietado")
    assert r.status_code == 202, r.text
    body = r.json()
    assert body["is_duplicate"] is False and body["ai_scheduled"] is True
    assert body["place_label"] == "Puente Test — Chiclayo, Chiclayo, Lambayeque"
    assert body["tracking_code"].startswith("PC-")
    inc = await only_incident(session)
    ev = (await session.scalars(select(Evidence).where(Evidence.incident_id == inc.id))).one()
    assert (ev.ai_status, ev.ai_job_type, ev.ai_triggered) == (AiStatus.PENDING, AiJobType.INITIAL, True)
    assert queue.jobs == [("assess_initial", (str(ev.id),))]
    assert len(uploads) == 1
    assert inc.nearest_poi_name == "Puente Test" and float(inc.priority_index) > 0


async def test_rama_b_duplicado_visual_no_consume_ia(client, session, world, queue, uploads, ip):
    first = (await send(client, ip, 0)).json()
    second = await send(client, ip, 0, dlat=M20)
    assert second.status_code == 202
    assert second.json()["is_duplicate"] is True and second.json()["ai_scheduled"] is False
    assert second.json()["tracking_code"] == first["tracking_code"]
    assert len(queue.jobs) == 1                       # solo el INITIAL: 0 tokens para el duplicado
    assert len(uploads) == 1                          # reutiliza el objeto ya guardado
    inc = await only_incident(session)
    assert inc.confirmations_count == 2
    dup = (await session.scalars(select(Evidence).where(Evidence.is_duplicate))).one()
    assert (dup.ai_status, dup.ai_triggered) == (AiStatus.SKIPPED, False)


async def test_rama_c_foto_distinta_antes_de_2_horas(client, session, world, queue, uploads, ip):
    await send(client, ip, 0)
    inc, ev0 = await mark_evaluated(session, datetime.now(UTC) - timedelta(minutes=90))
    r = await send(client, ip, 1, dlat=M20)
    assert r.json()["is_duplicate"] is False and r.json()["ai_scheduled"] is False
    assert len(queue.jobs) == 1 and len(uploads) == 2
    assert inc.confirmations_count == 2
    assert await session.scalar(select(func.count()).select_from(Evidence)) == 2


async def test_rama_c_si_la_evaluacion_inicial_sigue_pendiente(client, session, world, queue, uploads, ip):
    await send(client, ip, 0)
    r = await send(client, ip, 1, dlat=M20)
    assert r.json()["ai_scheduled"] is False and len(queue.jobs) == 1


async def test_rama_d_evolucion_tras_2_horas(client, session, world, queue, uploads, ip):
    await send(client, ip, 0)
    inc, ev0 = await mark_evaluated(session, datetime.now(UTC) - timedelta(hours=3))

    r = await send(client, ip, 1, dlat=M20)
    assert r.json()["ai_scheduled"] is True and r.json()["is_duplicate"] is False
    new = (await session.scalars(select(Evidence).where(Evidence.id != ev0.id))).one()
    assert (new.ai_job_type, new.ai_status) == (AiJobType.EVOLUTION, AiStatus.PENDING)
    assert queue.jobs[-1] == ("assess_evolution", (str(new.id), str(ev0.id)))

    # Con una evolución ya pendiente, otra foto distinta no genera otro trabajo de IA.
    r = await send(client, ip, 2, dlat=-M20)
    assert r.json()["ai_scheduled"] is False
    assert len(queue.jobs) == 2


@pytest.mark.parametrize(("minutes", "branch_d"), [(121, True), (120, True), (119, False)])
async def test_frontera_exacta_de_2_horas(client, session, world, queue, uploads, ip, minutes, branch_d):
    await send(client, ip, 0)
    captured = datetime.now(UTC).replace(microsecond=0)
    await mark_evaluated(session, captured - timedelta(minutes=minutes))
    r = await send(client, ip, 1, dlat=M20, captured_at=captured.isoformat())
    assert r.json()["ai_scheduled"] is branch_d


async def test_foto_capturada_antes_de_la_ultima_evaluacion_no_dispara_ia(client, session, world, queue, uploads, ip):
    await send(client, ip, 0)
    inc, ev0 = await mark_evaluated(session, datetime.now(UTC))
    old = (datetime.now(UTC) - timedelta(hours=5)).isoformat()   # sincronización offline tardía
    r = await send(client, ip, 1, dlat=M20, captured_at=old)
    assert r.json()["ai_scheduled"] is False


async def test_fuera_del_radio_de_35m_crea_otro_incidente(client, session, world, queue, uploads, ip):
    a = (await send(client, ip, 0)).json()
    b = (await send(client, ip, 0, dlat=M50)).json()
    assert a["tracking_code"] != b["tracking_code"]
    assert await session.scalar(select(func.count()).select_from(Incident)) == 2


async def test_incidente_resuelto_no_agrupa(client, session, world, queue, uploads, ip):
    a = (await send(client, ip, 0)).json()
    (await only_incident(session)).status = IncidentStatus.RESUELTO
    await session.flush()
    b = (await send(client, ip, 0)).json()
    assert a["tracking_code"] != b["tracking_code"]


async def test_radio_de_agrupacion_es_configurable(client, session, world, queue, uploads, ip):
    admin = await make_user(session, Role.ADMIN, None)
    h = {"Authorization": f"Bearer {create_token(admin.id, 'access')}"}
    assert (await client.patch("/api/admin/settings", headers=h, json={"dedup_radius_m": 80})).status_code == 200
    a = (await send(client, ip, 0)).json()
    b = (await send(client, ip, 1, dlat=M50)).json()      # ~50 m: ahora sí se agrupa
    assert a["tracking_code"] == b["tracking_code"]


async def test_fuera_de_peru_422_sin_subir_nada(client, session, world, queue, uploads, ip):
    r = await client.post("/api/public/reports", data={"lat": "0", "lng": "0"},
                          files={"photo": ("f.jpg", photo(0), "image/jpeg")}, headers={"CF-Connecting-IP": ip})
    assert r.status_code == 422 and r.json()["code"] == "OUT_OF_COVERAGE"
    assert uploads == [] and queue.jobs == []


@pytest.mark.parametrize("content", [b"%PDF-1.4 no soy imagen", b"", b"\xff\xd8\xff" + b"0" * (3 * 1024 * 1024)])
async def test_imagen_invalida_422(client, session, world, queue, uploads, ip, content):
    r = await client.post("/api/public/reports", data={"lat": str(LAT), "lng": str(LNG)},
                          files={"photo": ("f.jpg", content, "image/jpeg")}, headers={"CF-Connecting-IP": ip})
    assert r.status_code == 422 and r.json()["code"] == "INVALID_IMAGE"
    assert queue.jobs == []


@pytest.mark.parametrize("data", [{"lat": "91", "lng": "0"}, {"lat": "x", "lng": "0"}, {"lng": "0"}])
async def test_coordenadas_invalidas_422(client, world, queue, uploads, ip, data):
    r = await client.post("/api/public/reports", data=data,
                          files={"photo": ("f.jpg", photo(0), "image/jpeg")}, headers={"CF-Connecting-IP": ip})
    assert r.status_code == 422


async def test_fecha_de_captura_futura_se_corrige_y_muy_antigua_se_rechaza(client, session, world, queue, uploads, ip):
    future = (datetime.now(UTC) + timedelta(days=3)).isoformat()
    assert (await send(client, ip, 0, captured_at=future)).status_code == 202
    ev = (await session.scalars(select(Evidence))).one()
    assert ev.captured_at <= datetime.now(UTC)
    old = (datetime.now(UTC) - timedelta(days=45)).isoformat()
    r = await send(client, ip, 1, dlat=0.01, captured_at=old)
    assert r.status_code == 422 and r.json()["code"] == "CAPTURE_TOO_OLD"


async def test_rate_limit_por_ip_real(client, world, queue, uploads, ip, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_per_minute", 3)
    other = ip + "9"
    r = aioredis.from_url(get_settings().redis_url)
    await r.delete(f"rl:reports:{other}")
    codes = [(await send(client, ip, 0)).status_code for _ in range(4)]
    assert codes == [202, 202, 202, 429]
    limited = await send(client, ip, 0)
    assert limited.json()["code"] == "RATE_LIMITED" and limited.headers["retry-after"] == "60"
    assert (await send(client, other, 0)).status_code == 202       # otra IP no se ve afectada
    # X-Forwarded-For se usa si no hay CF-Connecting-IP
    xff = await client.post("/api/public/reports", data={"lat": str(LAT), "lng": str(LNG)},
                            files={"photo": ("f.jpg", photo(0), "image/jpeg")},
                            headers={"X-Forwarded-For": f"{ip}, 10.0.0.1"})
    assert xff.status_code == 429
    await r.delete(f"rl:reports:{other}")
    await r.aclose()


async def test_consulta_publica_por_codigo_solo_campos_publicos(client, session, world, queue, uploads, ip):
    code = (await send(client, ip, 0, reporter_note="nota")).json()["tracking_code"]
    inc = await only_incident(session)
    inc.ai_summary, inc.recommended_action = "diagnóstico interno", "acción interna"
    await session.flush()
    for variant in (code, code.lower()):
        r = await client.get(f"/api/public/reports/{variant}")
        assert r.status_code == 200
    body = r.json()
    assert body["status"] == "REPORTADO" and body["trend"] == "INICIAL"
    assert set(body) == {"tracking_code", "place_label", "infrastructure_type", "status", "current_urgency",
                         "trend", "confirmations_count", "created_at", "updated_at"}
    assert (await client.get("/api/public/reports/PC-0000-FFFF")).status_code == 404


async def _set_map(client, session, **body):
    admin = await make_user(session, Role.ADMIN, None)
    h = {"Authorization": f"Bearer {create_token(admin.id, 'access')}"}
    assert (await client.patch("/api/admin/settings", headers=h, json=body)).status_code == 200


async def test_mapa_publico_deshabilitado_403(client, session, world, ip):
    await _set_map(client, session, public_map_enabled=False)
    r = await client.get("/api/public/map", params={"lat": LAT, "lng": LNG})
    assert r.status_code == 403 and r.json()["code"] == "PUBLIC_MAP_DISABLED"


async def test_mapa_publico_limita_el_radio_al_maximo(client, session, world, queue, uploads, ip):
    await send(client, ip, 0)                              # incidente en el punto base
    await send(client, ip, 0, dlat=0.0135)                 # ~1.5 km al norte (otro distrito: 422 si no cae en Perú)
    await _set_map(client, session, public_map_max_radius_km=1.0)

    near = await client.get("/api/public/map", params={"lat": LAT + 0.0045, "lng": LNG, "radius_km": 50})
    body = near.json()
    assert near.status_code == 200 and body["effective_radius_km"] == 1.0   # min(50, máximo)
    assert len(body["features"]) == 1                                         # ~500 m sí; ~1 km más allá no

    far = await client.get("/api/public/map", params={"lat": LAT + 0.036, "lng": LNG})   # ~4 km
    assert far.json()["features"] == [] and far.json()["effective_radius_km"] == 1.0

    default = await client.get("/api/public/map", params={"lat": LAT, "lng": LNG})
    assert default.json()["effective_radius_km"] == 1.0                       # sin radius_km => máximo
    small = await client.get("/api/public/map", params={"lat": LAT, "lng": LNG, "radius_km": 0.2})
    assert small.json()["effective_radius_km"] == 0.2


async def test_mapa_publico_no_expone_datos_privados(client, session, world, queue, uploads, ip):
    await send(client, ip, 0, reporter_note="teléfono 999")
    inc = await only_incident(session)
    inc.ai_summary = "secreto"
    await session.flush()
    r = await client.get("/api/public/map", params={"lat": LAT, "lng": LNG})
    props = r.json()["features"][0]["properties"]
    assert set(props) == {"place_label", "infrastructure_type", "current_urgency", "trend", "status",
                          "confirmations_count", "updated_at"}
    assert "secreto" not in r.text and "999" not in r.text

