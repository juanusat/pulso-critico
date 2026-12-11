"""Fixtures de integración. Requieren `docker compose up -d postgis redis` y `alembic upgrade head`.

Cada test corre dentro de una transacción que se revierte al final.
"""
import os
import uuid
from collections.abc import AsyncIterator

# Los tests corren en el host: apuntan a los puertos publicados en 127.0.0.1.
os.environ["POSTGRES_HOST"] = os.environ.get("TEST_POSTGRES_HOST", "127.0.0.1")
os.environ["POSTGRES_PORT"] = os.environ.get("TEST_POSTGRES_PORT", "4132")
os.environ["REDIS_URL"] = os.environ.get("TEST_REDIS_URL", "redis://127.0.0.1:4133/15")
os.environ["MINIO_ENDPOINT"] = os.environ.get("TEST_MINIO_ENDPOINT", "127.0.0.1:4134")
os.environ.setdefault("JWT_SECRET", "secreto-de-pruebas-no-usar-en-produccion")
# Base de datos propia: los tests no deben chocar con los datos del seed.
os.environ["POSTGRES_DB"] = TEST_DB = "pulsocritico_test"


def _prepare_test_database() -> None:
    import psycopg2
    from alembic.config import Config

    from alembic import command
    from app.core.config import get_settings

    s = get_settings()
    conn = psycopg2.connect(host=s.postgres_host, port=s.postgres_port, user=s.postgres_user,
                            password=s.postgres_password, dbname="postgres")
    conn.autocommit = True
    with conn.cursor() as cur:
        cur.execute("SELECT 1 FROM pg_database WHERE datname = %s", (TEST_DB,))
        if cur.fetchone() is None:
            cur.execute(f"CREATE DATABASE {TEST_DB}")
    conn.close()
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    cfg = Config(os.path.join(root, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(root, "alembic"))
    command.upgrade(cfg, "head")


_prepare_test_database()

import pytest_asyncio  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.db.models import Incident, Role, Ubigeo, UbigeoLevel, User  # noqa: E402
from app.db.session import get_session  # noqa: E402
from app.main import app  # noqa: E402

PASSWORD = "Clave-de-prueba-123"


def _square(lon: float, lat: float) -> str:
    d = 0.01
    ring = f"{lon} {lat},{lon + d} {lat},{lon + d} {lat + d},{lon} {lat + d},{lon} {lat}"
    return f"SRID=4326;MULTIPOLYGON((({ring})))"


@pytest_asyncio.fixture
async def session() -> AsyncIterator[AsyncSession]:
    engine = create_async_engine(get_settings().database_url)
    async with engine.connect() as conn:
        trans = await conn.begin()
        async with AsyncSession(
            bind=conn, join_transaction_mode="create_savepoint", expire_on_commit=False
        ) as s:
            yield s
        await trans.rollback()
    await engine.dispose()


@pytest_asyncio.fixture
async def client(session: AsyncSession) -> AsyncIterator[AsyncClient]:
    async def _override() -> AsyncIterator[AsyncSession]:
        yield session

    app.dependency_overrides[get_session] = _override
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()


@pytest_asyncio.fixture
async def territory(session: AsyncSession) -> dict[str, str]:
    """Lambayeque (14) con Chiclayo (1401: 140101 y 140105) y Piura (20: 200101)."""
    rows = [
        ("14", UbigeoLevel.DEP, "Lambayeque", None, -79.9, -6.8),
        ("1401", UbigeoLevel.PROV, "Chiclayo", "14", -79.9, -6.8),
        ("140101", UbigeoLevel.DIST, "Chiclayo", "1401", -79.85, -6.77),
        ("140105", UbigeoLevel.DIST, "José Leonardo Ortiz", "1401", -79.83, -6.75),
        ("20", UbigeoLevel.DEP, "Piura", None, -80.6, -5.2),
        ("200101", UbigeoLevel.DIST, "Piura", "20", -80.63, -5.19),
    ]
    for code, level, name, parent, lon, lat in rows:
        session.add(Ubigeo(code=code, level=level, name=name, parent_code=parent,
                           dep_name="Lambayeque" if code.startswith("14") else "Piura",
                           prov_name=(("Chiclayo" if code.startswith("14") else "Piura") if len(code) >= 4 else None),
                           geom=_square(lon, lat)))
        await session.flush()
    for code in ("140101", "140105", "200101"):
        session.add(Incident(tracking_code=f"T-{code}-{uuid.uuid4().hex[:4]}".upper(),
                             place_label=f"Incidente {code}", ubigeo_code=code,
                             geom="SRID=4326;POINT(-79.85 -6.77)"))
    await session.flush()
    return {c: c for c, *_ in rows}


async def make_user(session: AsyncSession, role: Role, scope: str | None,
                    email: str | None = None, active: bool = True) -> User:
    user = User(email=email or f"{role.value.lower()}-{uuid.uuid4().hex[:6]}@prueba.pe",
                password_hash=hash_password(PASSWORD), full_name="Operador de prueba",
                entity_name="Entidad de prueba", role=role, ubigeo_scope=scope, is_active=active)
    session.add(user)
    await session.flush()
    return user



# --- fixtures de reportes (cola falsa, almacenamiento falso, IP única, mundo con POI) -------------
import pytest  # noqa: E402
import redis.asyncio as aioredis  # noqa: E402
from sqlalchemy import delete  # noqa: E402

from app.core import storage  # noqa: E402
from app.core.queue import get_queue  # noqa: E402
from app.db.models import CriticalPoi, PoiCategory  # noqa: E402
from tests.helpers import LAT, LNG, FakeQueue  # noqa: E402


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


@pytest_asyncio.fixture
async def ip():
    """IP única por test + limpieza de claves de Redis que comparten las pruebas."""
    address = f"203.0.113.{uuid.uuid4().int % 250 + 1}"
    r = aioredis.from_url(get_settings().redis_url)
    await r.delete("system_settings", f"rl:reports:{address}")
    yield address
    await r.delete("system_settings", f"rl:reports:{address}")
    await r.aclose()


@pytest_asyncio.fixture
async def world(session: AsyncSession, territory):
    await session.execute(delete(Incident))      # parte sin incidentes previos
    session.add(CriticalPoi(name="Puente Test", category=PoiCategory.PUENTE, impact_weight=20,
                            ubigeo_code="140101", geom=f"SRID=4326;POINT({LNG} {LAT})"))
    await session.flush()




@pytest_asyncio.fixture
async def redis_clean():
    """Vacía la base de Redis dedicada a tests (caché de geometrías, ajustes, límites)."""
    r = aioredis.from_url(get_settings().redis_url)
    await r.flushdb()
    yield
    await r.flushdb()
    await r.aclose()
