"""Validación, saneamiento y huella perceptual de imágenes subidas."""
import io
import uuid
from dataclasses import dataclass
from datetime import datetime

import imagehash
from PIL import Image, ImageOps, UnidentifiedImageError

from app.core.config import get_settings

MAX_SIDE = 1280
WEBP_QUALITY = 80
MAX_PIXELS = 40_000_000  # defensa contra "decompression bombs"
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}
HAMMING_DUPLICATE_THRESHOLD = 6

Image.MAX_IMAGE_PIXELS = MAX_PIXELS


class ImageValidationError(ValueError):
    """La imagen no cumple las reglas de formato o tamaño (mensaje apto para el usuario)."""


@dataclass(frozen=True)
class ProcessedImage:
    data: bytes
    phash: str
    width: int
    height: int


def _detect_format(raw: bytes) -> str | None:
    """Detección por magic bytes, independiente del Content-Type declarado."""
    if raw.startswith(b"\xff\xd8\xff"):
        return "JPEG"
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "PNG"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "WEBP"
    return None


def process_image(raw: bytes) -> ProcessedImage:
    """Valida y re-codifica a WebP sin metadatos (EXIF/GPS), máx. 1280 px, y calcula el pHash."""
    if not raw:
        raise ImageValidationError("La fotografía está vacía.")
    if len(raw) > get_settings().max_upload_bytes:
        raise ImageValidationError("La fotografía supera el tamaño máximo permitido (3 MB).")
    if _detect_format(raw) not in ALLOWED_FORMATS:
        raise ImageValidationError("Formato no permitido. Use JPEG, PNG o WebP.")
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            probe.verify()
        with Image.open(io.BytesIO(raw)) as opened:
            if opened.format not in ALLOWED_FORMATS:
                raise ImageValidationError("Formato no permitido. Use JPEG, PNG o WebP.")
            rotated = ImageOps.exif_transpose(opened)  # aplica la rotación antes de descartar EXIF
            img = rotated.convert("RGB")
    except ImageValidationError:
        raise
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, SyntaxError) as exc:
        raise ImageValidationError("La fotografía está dañada o no es una imagen válida.") from exc

    img.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    img.save(out, format="WEBP", quality=WEBP_QUALITY, method=4)  # sin exif= => sin metadatos
    return ProcessedImage(
        data=out.getvalue(), phash=str(imagehash.phash(img)), width=img.width, height=img.height
    )


def hamming_distance(hash_a: str, hash_b: str) -> int:
    return (int(hash_a, 16) ^ int(hash_b, 16)).bit_count()


def is_visual_duplicate(hash_a: str, hash_b: str) -> bool:
    return hamming_distance(hash_a, hash_b) <= HAMMING_DUPLICATE_THRESHOLD


def build_media_key(when: datetime | None = None) -> str:
    """Clave de objeto: `YYYY/MM/{uuid}.webp`."""
    when = when or datetime.now()
    return f"{when:%Y/%m}/{uuid.uuid4()}.webp"

