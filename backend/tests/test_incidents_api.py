import csv
import io
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import storage
from app.core.security import create_token
from app.db.models import (
    AiStatus,
    CriticalPoi,
    EventType,
    Evidence,
    Incident,
    IncidentEvent,
    IncidentStatus,
    PoiCategory,
    Role,
    SourceType,
    Trend,
    User,
)
from app.services.incident_service import refresh_priority
from tests.conftest import make_user
from tests.helpers import photo


def auth(user: User) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_token(user.id, 'access')}"}


@pytest.fixture
async def data(session: AsyncSession, territory) -> dict[str, Incident]:
    """Cuatro incidentes: dos en Chiclayo (140101), uno en JLO (140105) y uno en Piura (200101)."""
    await session.execute(Incident.__table__.delete())
    specs = [
        ("A", "140101", "-79.8450 -6.7650", "puente", 4.6, Trend.EMPEORANDO, 120, "Puente Reque"),
        ("B", "140101", "-79.8445 -6.7655", "via", 2.2, Trend.ESTABLE, 40, "=SUMA(1+1) Avenida"),
        ("C", "140105", "-79.8250 -6.7450", "colegio", 3.4, Trend.MEJORANDO, 80, "Colegio JLO"),
        ("D", "200101", "-80.6250 -5.1850", "drenaje", 3.0, Trend.INICIAL, 60, "Dren Piura"),
    ]
    out: dict[str, Incident] = {}
    for key, ubigeo, wkt, infra, urg, trend, prio, label in specs:
        inc = Incident(tracking_code=f"PC-TEST-{key}", place_label=label, ubigeo_code=ubigeo,
                       geom=f"SRID=4326;POINT({wkt})", infrastructure_type=infra, current_urgency=urg,
                       trend=trend, priority_index=prio)
        session.add(inc)
        out[key] = inc
    await session.flush()
    return out


async def users(session: AsyncSession) -> dict[str, User]:
    return {
        "admin": await make_user(session, Role.ADMIN, None),
        "nacional": await make_user(session, Role.NACIONAL, None),
        "lambayeque": await make_user(session, Role.REGIONAL, "14"),
        "piura": await make_user(session, Role.REGIONAL, "20"),
        "chiclayo": await make_user(session, Role.LOCAL, "140101"),
        "jlo": await make_user(session, Role.LOCAL, "140105"),
    }


def codes(resp) -> list[str]:
    return [i["tracking_code"][-1] for i in resp.json()["items"]]


async def test_listado_respeta_la_jurisdiccion_de_cada_rol(client: AsyncClient, session: AsyncSession, data):
    u = await users(session)
    expected = {"admin": "ABCD", "nacional": "ABCD", "lambayeque": "ABC", "piura": "D",
                "chiclayo": "AB", "jlo": "C"}
    for name, want in expected.items():
        r = await client.get("/api/incidents", headers=auth(u[name]))
        assert r.status_code == 200
        assert "".join(sorted(codes(r))) == want, name
        assert r.json()["total"] == len(want)


async def test_el_cliente_no_puede_ampliar_su_jurisdiccion_con_filtros(client, session, data):
    u = await users(session)
    r = await client.get("/api/incidents", headers=auth(u["chiclayo"]),
                         params={"search": "Dren Piura", "bbox": "-90,-90,90,90"})
    assert r.json()["total"] == 0
    for path in ("/api/incidents/geojson", "/api/incidents/export.csv"):
        r = await client.get(path, headers=auth(u["jlo"]), params={"search": "Puente"})
        assert "PC-TEST-A" not in r.text


async def test_detalle_fuera_de_jurisdiccion_da_404_y_acciones_tambien(client, session, data):
    u = await users(session)
    other = data["D"]
    h = auth(u["lambayeque"])
    assert (await client.get(f"/api/incidents/{other.id}", headers=h)).status_code == 404
    assert (await client.patch(f"/api/incidents/{other.id}/status", headers=h,
                               json={"status": "VERIFICADO"})).status_code == 404
    r = await client.post(f"/api/incidents/{other.id}/official-evidence", headers=h,
                          data={"official_stage": "VERIFICACION"}, files={"photo": ("f.jpg", photo(0), "image/jpeg")})
    assert r.status_code == 404
    await session.refresh(other)
    assert other.status == IncidentStatus.REPORTADO
    assert (await client.get(f"/api/incidents/{uuid.uuid4()}", headers=h)).status_code == 404


async def test_requiere_autenticacion(client, data):
    for path in ("/api/incidents", "/api/incidents/geojson", "/api/incidents/export.csv",
                 f"/api/incidents/{data['A'].id}", "/api/admin/metrics"):
        assert (await client.get(path)).status_code == 401


async def test_filtros_orden_y_paginacion(client, session, data):
    h = auth((await users(session))["nacional"])

    async def ask(**params):
        return (await client.get("/api/incidents", headers=h, params=params)).json()

    assert [i["tracking_code"][-1] for i in (await ask())["items"]] == ["A", "C", "D", "B"]   # por prioridad
    assert [i["tracking_code"][-1] for i in (await ask(sort="urgency"))["items"]] == ["A", "C", "D", "B"]
    assert (await ask(trend="EMPEORANDO"))["total"] == 1
    assert (await ask(infrastructure_type="colegio"))["items"][0]["tracking_code"].endswith("C")
    assert (await ask(min_urgency=3.0, max_urgency=3.4))["total"] == 2
    assert (await ask(search="pc-test-b"))["total"] == 1
    assert (await ask(search="%"))["total"] == 0                       # el comodín se escapa
    p1 = await ask(page=1, page_size=3)
    p2 = await ask(page=2, page_size=3)
    assert (len(p1["items"]), len(p2["items"]), p1["total"]) == (3, 1, 4)
    assert (await ask(status="RESUELTO"))["total"] == 0
    bad = await client.get("/api/incidents", headers=h, params={"page_size": 101})
    assert bad.status_code == 422


async def test_filtro_bbox(client, session, data):
    h = auth((await users(session))["nacional"])
    r = await client.get("/api/incidents", headers=h, params={"bbox": "-6.80,-79.90,-6.70,-79.80"})
    assert r.json()["total"] == 3                                      # A, B y C; no Piura
    r = await client.get("/api/incidents/geojson", headers=h, params={"bbox": "-5.2,-80.7,-5.1,-80.6"})
    assert [f["properties"]["tracking_code"] for f in r.json()["features"]] == ["PC-TEST-D"]
    for bad in ("1,2,3", "a,b,c,d", "10,0,5,1", "-91,0,0,0"):
        assert (await client.get("/api/incidents", headers=h, params={"bbox": bad})).status_code == 422


async def test_geojson_es_ligero_y_ordenado(client, session, data):
    h = auth((await users(session))["nacional"])
    body = (await client.get("/api/incidents/geojson", headers=h)).json()
    assert body["type"] == "FeatureCollection" and len(body["features"]) == 4 and body["truncated"] is False
    first = body["features"][0]
    assert first["geometry"]["type"] == "Point" and first["geometry"]["coordinates"] == [-79.845, -6.765]
    assert first["properties"]["priority_index"] == 120.0
    assert (await client.get("/api/incidents/geojson", headers=h, params={"limit": 2})).json()["truncated"] is True


async def test_csv_prioriza_y_neutraliza_formulas(client, session, data):
    h = auth((await users(session))["lambayeque"])
    r = await client.get("/api/incidents/export.csv", headers=h)
    assert r.headers["content-type"].startswith("text/csv")
    assert "attachment" in r.headers["content-disposition"]
    rows = list(csv.DictReader(io.StringIO(r.text.lstrip("\ufeff"))))
    assert [x["codigo"] for x in rows] == ["PC-TEST-A", "PC-TEST-C", "PC-TEST-B"]
    assert rows[2]["lugar"].startswith("'=SUMA")                      # no se interpreta como fórmula
    assert "Dren Piura" not in r.text


async def test_detalle_completo(client, session, data):
    h = auth((await users(session))["chiclayo"])
    inc = data["A"]
    session.add(Evidence(incident_id=inc.id, minio_key="2026/12/x.webp", phash="0" * 16,
                         captured_at=inc.created_at, ai_status=AiStatus.COMPLETED, score_assigned=4.6))
    session.add(IncidentEvent(incident_id=inc.id, event_type=EventType.CREATED, to_status="REPORTADO"))
    await session.flush()
    d = (await client.get(f"/api/incidents/{inc.id}", headers=h)).json()
    assert d["tracking_code"] == "PC-TEST-A" and d["ubigeo_name"] == "Chiclayo"
    assert d["evidences"][0]["media_url"] == "/media/2026/12/x.webp" and d["evidences"][0]["score_assigned"] == 4.6
    assert d["events"][0]["event_type"] == "CREATED" and d["lat"] == -6.765 and d["lng"] == -79.845
    assert "uploaded_by" not in d["evidences"][0]


async def test_ciclo_de_vida_completo_y_auditoria(client, session, data):
    u = await users(session)
    h = auth(u["chiclayo"])
    inc = data["B"]
    for step in ("VERIFICADO", "EN_REPARACION", "RESUELTO"):
        r = await client.patch(f"/api/incidents/{inc.id}/status", headers=h, json={"status": step, "notes": "ok"})
        assert r.status_code == 200 and r.json()["status"] == step
    events = (await session.scalars(select(IncidentEvent).where(
        IncidentEvent.event_type == EventType.STATUS_CHANGED).order_by(IncidentEvent.created_at))).all()
    assert [(e.from_status, e.to_status, e.actor_user_id) for e in events] == [
        ("REPORTADO", "VERIFICADO", u["chiclayo"].id), ("VERIFICADO", "EN_REPARACION", u["chiclayo"].id),
        ("EN_REPARACION", "RESUELTO", u["chiclayo"].id)]


@pytest.mark.parametrize(("start", "target", "ok"), [
    ("REPORTADO", "EN_REPARACION", False), ("REPORTADO", "RESUELTO", False), ("REPORTADO", "DESCARTADO", True),
    ("VERIFICADO", "REPORTADO", False), ("EN_REPARACION", "RESUELTO", True),
    ("RESUELTO", "EN_REPARACION", False), ("DESCARTADO", "VERIFICADO", False)])
async def test_transiciones_validas_e_invalidas(client, session, data, start, target, ok):
    inc = data["A"]
    inc.status = IncidentStatus(start)
    await session.flush()
    r = await client.patch(f"/api/incidents/{inc.id}/status", headers=auth((await users(session))["nacional"]),
                           json={"status": target})
    assert r.status_code == (200 if ok else 409)
    if not ok:
        assert r.json()["code"] == "INVALID_TRANSITION" and "Transiciones permitidas" in r.json()["detail"]
        await session.refresh(inc)
        assert inc.status.value == start


async def test_evidencia_oficial_con_cierre(client, session, data, monkeypatch):
    uploaded: list[str] = []

    async def fake_upload(key, payload, content_type="image/webp"):
        uploaded.append(key)

    monkeypatch.setattr(storage, "upload_bytes", fake_upload)
    u = await users(session)
    inc = data["A"]
    inc.status = IncidentStatus.EN_REPARACION
    await session.flush()
    r = await client.post(
        f"/api/incidents/{inc.id}/official-evidence", headers=auth(u["chiclayo"]),
        data={"official_stage": "REPARACION_COMPLETA", "notes": "Obra concluida", "new_status": "RESUELTO"},
        files={"photo": ("f.jpg", photo(1), "image/jpeg")})
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "RESUELTO" and r.json()["media_url"].startswith("/media/")
    ev = (await session.scalars(select(Evidence).where(Evidence.incident_id == inc.id))).one()
    assert (ev.source_type, ev.official_stage, ev.uploaded_by, ev.ai_status) == (
        SourceType.OFFICIAL, "REPARACION_COMPLETA", u["chiclayo"].id, AiStatus.SKIPPED)
    assert len(uploaded) == 1
    types = (await session.scalars(select(IncidentEvent.event_type).where(IncidentEvent.incident_id == inc.id))).all()
    assert set(types) == {EventType.OFFICIAL_PHOTO, EventType.STATUS_CHANGED}
    # Un incidente resuelto deja de agrupar reportes nuevos (ya cubierto en test_reports) y es final:
    again = await client.patch(f"/api/incidents/{inc.id}/status", headers=auth(u["chiclayo"]), json={"status": "VERIFICADO"})
    assert again.status_code == 409


async def test_evidencia_oficial_con_transicion_invalida_no_sube_nada(client, session, data, monkeypatch):
    uploaded: list[str] = []

    async def fake_upload(key, payload, content_type="image/webp"):
        uploaded.append(key)

    monkeypatch.setattr(storage, "upload_bytes", fake_upload)
    r = await client.post(
        f"/api/incidents/{data['A'].id}/official-evidence", headers=auth((await users(session))["nacional"]),
        data={"official_stage": "AVANCE", "new_status": "RESUELTO"}, files={"photo": ("f.jpg", photo(0), "image/jpeg")})
    assert r.status_code == 409 and uploaded == []
    bad = await client.post(
        f"/api/incidents/{data['A'].id}/official-evidence", headers=auth((await users(session))["nacional"]),
        data={"official_stage": "AVANCE"}, files={"photo": ("f.jpg", b"%PDF", "application/pdf")})
    assert bad.status_code == 422 and bad.json()["code"] == "INVALID_IMAGE"


async def test_metricas_solo_admin_y_con_ahorro_de_ia(client, session, data):
    u = await users(session)
    inc = data["A"]
    for dup, status in [(False, AiStatus.COMPLETED), (True, AiStatus.SKIPPED), (True, AiStatus.SKIPPED),
                        (False, AiStatus.SKIPPED), (False, AiStatus.PENDING)]:
        session.add(Evidence(incident_id=inc.id, minio_key="k", phash="0" * 16, captured_at=inc.created_at,
                             is_duplicate=dup, ai_status=status))
    await session.flush()
    assert (await client.get("/api/admin/metrics", headers=auth(u["nacional"]))).status_code == 403
    m = (await client.get("/api/admin/metrics", headers=auth(u["admin"]))).json()
    assert m["incidents_total"] == 4 and m["incidents_by_status"] == {"REPORTADO": 4}
    assert (m["evidences_total"], m["duplicates_total"], m["duplicates_pct"]) == (5, 2, 40.0)
    assert (m["ai_calls_avoided"], m["ai_completed"], m["ai_pending"]) == (3, 1, 1)
    assert m["ai_today"]["paid_calls_limit"] > 0 and isinstance(m["queue_pending"], int)


async def test_corredor_vital_interrumpido_en_radio_2km(client, session, data):
    u = await users(session)
    h = auth(u["nacional"])
    # Puente crítico A está en (-79.8450, -6.7650) con urgencia 4.6
    # Agregamos 2 servicios esenciales dentro de 2 km y 1 fuera (~5 km) + 1 energía (no esencial de corredor)
    session.add_all([
        CriticalPoi(name="Hospital Regional Test", category=PoiCategory.HOSPITAL, impact_weight=25,
                    ubigeo_code="140101", geom="SRID=4326;POINT(-79.8400 -6.7610)"),
        CriticalPoi(name="Planta Agua Test", category=PoiCategory.AGUA_SANEAMIENTO, impact_weight=20,
                    ubigeo_code="140101", geom="SRID=4326;POINT(-79.8350 -6.7650)"),
        CriticalPoi(name="Hospital Lejano", category=PoiCategory.HOSPITAL, impact_weight=25,
                    ubigeo_code="140101", geom="SRID=4326;POINT(-79.8000 -6.7200)"),
        CriticalPoi(name="Subestación Cerca", category=PoiCategory.ENERGIA, impact_weight=15,
                    ubigeo_code="140101", geom="SRID=4326;POINT(-79.8440 -6.7650)"),
    ])
    await session.flush()

    inc_a = data["A"]
    await refresh_priority(session, inc_a)
    await session.flush()
    # 4.6*18 (82.8) + poi_bonus(15, ~110m -> 15) + conf(1*2.5=2.5) + empeorando(15) + corridor(10+3*2=16) = 131.30
    assert float(inc_a.priority_index) >= 130.0

    detail = (await client.get(f"/api/incidents/{inc_a.id}", headers=h)).json()
    vc = detail["vital_corridor"]
    assert vc is not None and vc["interrupted"] is True
    assert vc["radius_m"] == 2000 and vc["affected_count"] >= 2
    names = {s["name"] for s in vc["affected_services"]}
    assert "Hospital Regional Test" in names and "Planta Agua Test" in names
    assert "Hospital Lejano" not in names and "Subestación Cerca" not in names
    assert detail["vital_corridor_alert"] is True

    # Vía no crítica B (urgencia 2.2) no dispara corredor vital
    detail_b = (await client.get(f"/api/incidents/{data['B'].id}", headers=h)).json()
    assert detail_b["vital_corridor"] is None and detail_b["vital_corridor_alert"] is False

    # El listado incluye el indicador vital_corridor_alert en A pero no en B
    listing = (await client.get("/api/incidents", headers=h)).json()["items"]
    by_code = {item["tracking_code"]: item for item in listing}
    assert by_code["PC-TEST-A"]["vital_corridor_alert"] is True
    assert by_code["PC-TEST-B"]["vital_corridor_alert"] is False

