"""Escenarios y generación de imágenes sintéticas para `seed.py --mode=test`."""
import io
import os
import random
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

# Categoría de POI -> prefijo de los archivos de `fotos_kiro/` (4 tomas por tipo, 1 = leve ... 4 = grave).
PHOTO_KIND_BY_CATEGORY = {
    "PUENTE": "puente", "COLEGIO": "colegio", "HOSPITAL": "edificacion",
    "AGUA_SANEAMIENTO": "drenaje", "ENERGIA": "poste", "VIA_PRINCIPAL": "carretera",
    "REFUGIO": "edificacion",
}
PHOTOS_PER_KIND = 4

INFRA_BY_CATEGORY = {
    "PUENTE": "puente", "COLEGIO": "colegio", "HOSPITAL": "edificacion",
    "AGUA_SANEAMIENTO": "drenaje", "ENERGIA": "poste_electrico",
    "VIA_PRINCIPAL": "via", "REFUGIO": "edificacion",
}

SUMMARY = {
    "low": "Daño menor y localizado. {tipo} operativo con afectación cosmética.",
    "mid": "Afectación parcial por lluvias e inundación. {tipo} con uso restringido.",
    "high": "Daño estructural relevante en {tipo}. Riesgo de interrupción del servicio.",
    "crit": "Riesgo inminente de colapso en {tipo}. Se recomienda cierre total inmediato.",
}
ACTION = {
    "low": "Monitorear tras la siguiente lluvia y programar mantenimiento menor.",
    "mid": "Señalizar, restringir el paso y enviar cuadrilla de inspección en 24 h.",
    "high": "Apuntalar, desviar tránsito y movilizar maquinaria y sacos terreros.",
    "crit": "Cierre total, evacuar el entorno y activar atención de emergencia (COER).",
}


def severity_band(score: float) -> str:
    return "low" if score < 2.0 else "mid" if score < 3.0 else "high" if score < 4.0 else "crit"


@dataclass(frozen=True)
class Scenario:
    scores: tuple[float, ...]   # una evaluación IA por elemento (la primera es INITIAL)
    status: str                 # estado operativo final


# 25 escenarios: 4 EMPEORANDO largos, 5 ESTABLE, 6 MEJORANDO, 10 variados/sin evolución.
SCENARIOS: tuple[Scenario, ...] = (
    Scenario((2.2, 3.0, 4.2), "REPORTADO"),
    Scenario((2.0, 2.8, 3.4, 4.6), "VERIFICADO"),
    Scenario((3.0, 3.8, 4.8), "EN_REPARACION"),
    Scenario((1.8, 2.6, 3.4, 4.0), "REPORTADO"),
    Scenario((2.4, 3.2, 4.0), "VERIFICADO"),
    Scenario((3.0, 3.0), "REPORTADO"),
    Scenario((2.6, 2.6, 2.6), "VERIFICADO"),
    Scenario((3.4, 3.4), "EN_REPARACION"),
    Scenario((1.6, 1.6), "REPORTADO"),
    Scenario((4.0, 4.0, 4.0), "VERIFICADO"),
    Scenario((4.2, 3.6, 2.8), "EN_REPARACION"),
    Scenario((3.8, 3.0, 2.2), "EN_REPARACION"),
    Scenario((4.6, 3.8, 3.0, 2.0), "RESUELTO"),
    Scenario((4.0, 3.2, 2.0), "RESUELTO"),
    Scenario((3.6, 2.8, 1.8), "RESUELTO"),
    Scenario((3.4,), "REPORTADO"),
    Scenario((2.8,), "REPORTADO"),
    Scenario((4.4,), "VERIFICADO"),
    Scenario((1.4,), "DESCARTADO"),
    Scenario((2.0,), "REPORTADO"),
    Scenario((3.2,), "REPORTADO"),
    Scenario((2.2, 3.4), "REPORTADO"),
    Scenario((3.0, 4.4), "VERIFICADO"),
    Scenario((4.8, 4.8), "EN_REPARACION"),
    Scenario((2.0, 1.6), "REPORTADO"),
)

# (prefijo UBIGEO, cuántos incidentes): garantiza datos para cada cuenta demo.
QUOTAS: tuple[tuple[str, int], ...] = (
    ("140101", 5), ("140105", 4), ("140106", 2), ("14", 3), ("20", 5), ("13", 3), ("15", 3),
)


def render_scene(seed: int, severity: float, variant: int, repaired: bool = False) -> bytes:
    """Foto sintética de una estructura con grietas, escombros y agua según la severidad."""
    rng = random.Random(seed * 1000 + variant)
    w, h = 960, 720
    img = Image.new("RGB", (w, h))
    px = ImageDraw.Draw(img)
    for y in range(h):  # cielo degradado y suelo
        t = y / h
        px.line([(0, y), (w, y)], fill=(int(130 + 90 * t), int(170 + 50 * t), int(215 - 40 * t))
                if y < h * 0.55 else (110 - int(30 * t), 95 - int(25 * t), 70))
    base = random.Random(seed)
    x0, y0 = base.randint(80, 220), base.randint(150, 230)
    x1, y1 = w - base.randint(80, 220), base.randint(420, 500)
    px.rectangle((x0, y0, x1, y1), fill=(150, 150, 145), outline=(60, 60, 60), width=6)
    px.rectangle((x0, y0, x1, y0 + 30), fill=(105, 105, 100))

    if not repaired:
        n = int(2 + severity * 3)
        for _ in range(n):
            sx, sy = rng.randint(x0, x1), rng.randint(y0, y1)
            pts = [(sx, sy)]
            for _ in range(rng.randint(4, 8)):
                sx += rng.randint(-60, 60)
                sy += rng.randint(15, 60)
                pts.append((sx, sy))
            px.line(pts, fill=(25, 25, 25), width=max(2, int(severity * 2)))
        if severity >= 3.0:  # escombros y agua
            for _ in range(int(severity * 4)):
                cx, cy = rng.randint(x0 - 40, x1 + 40), rng.randint(y1, h - 30)
                r = rng.randint(14, 42)
                px.ellipse((cx - r, cy - r // 2, cx + r, cy + r // 2), fill=(70, 62, 55))
            px.rectangle((0, h - 70, w, h), fill=(90, 120, 135))
        # Mancha de gran tamaño propia de cada toma: asegura distancia de Hamming > 6.
        bx, by = rng.randint(0, w // 2), rng.randint(0, h // 2)
        px.ellipse((bx, by, bx + w // 2, by + h // 2), fill=(rng.randint(0, 70),) * 3)
    else:
        px.rectangle((x0 + 10, y0 + 40, x1 - 10, y0 + 70), fill=(235, 190, 40))  # obra concluida
    img = img.filter(ImageFilter.GaussianBlur(1.2))
    out = io.BytesIO()
    img.save(out, format="JPEG", quality=88)
    return out.getvalue()



def photos_dir() -> Path:
    env = os.environ.get("PHOTOS_DIR")
    if env:
        return Path(env)
    if Path("/srv/fotos_kiro").exists():
        return Path("/srv/fotos_kiro")
    return Path(__file__).resolve().parents[3] / "fotos_kiro"


def load_photo(kind: str, number: int) -> bytes | None:
    path = photos_dir() / f"{kind}-{number}.jpg"
    return path.read_bytes() if path.exists() else None


def photo_preference(score: float) -> list[int]:
    """Orden de preferencia de tomas (1..4) según la severidad: la más cercana primero."""
    target = 1 if score < 2.4 else 2 if score < 3.2 else 3 if score < 4.0 else 4
    return sorted(range(1, PHOTOS_PER_KIND + 1), key=lambda n: (abs(n - target), n))
