"""Utilidades de prueba compartidas (fotos, envío de reportes, estado de incidentes)."""
import io
from datetime import datetime

from httpx import AsyncClient
from PIL import Image, ImageChops, ImageDraw
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import AiStatus, Evidence, Incident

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


