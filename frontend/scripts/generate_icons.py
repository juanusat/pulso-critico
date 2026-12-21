"""Genera los recursos de la PWA (iconos, favicon) a partir del logo maestro.

    ../backend/.venv/bin/python scripts/generate_icons.py [scripts/logo-master.jpg]
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / "public"
ICONS = OUT / "icons"
# Recorte ajustado al pin para tamaños de favicon, donde el logo completo se vería diminuto.
FAVICON_CROP = (0.21, 0.19, 0.83, 0.81)


def rounded(img: Image.Image, radius_ratio: float = 0.22) -> Image.Image:
    size = img.size[0]
    mask = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size * 4, size * 4), radius=int(size * 4 * radius_ratio), fill=255)
    out = img.convert("RGBA")
    out.putalpha(mask.resize((size, size), Image.LANCZOS))
    return out


def main(source: str) -> None:
    master = Image.open(source).convert("RGB")
    if master.width != master.height:
        side = min(master.size)
        master = master.crop(((master.width - side) // 2, (master.height - side) // 2,
                              (master.width + side) // 2, (master.height + side) // 2))
    ICONS.mkdir(parents=True, exist_ok=True)

    def resized(size: int) -> Image.Image:
        return master.resize((size, size), Image.LANCZOS)

    rounded(resized(192)).save(ICONS / "pwa-192.png", optimize=True)
    rounded(resized(512)).save(ICONS / "pwa-512.png", optimize=True)
    # "maskable": a sangre; el contenido ya queda dentro del 80 % central (zona segura).
    resized(512).save(ICONS / "maskable-512.png", optimize=True)
    resized(180).save(ICONS / "apple-touch-icon.png", optimize=True)  # iOS aplica su propia máscara

    w, h = master.size
    box = tuple(int(v * s) for v, s in zip(FAVICON_CROP, (w, h, w, h), strict=True))
    crop = master.crop(box)
    crop = crop.crop((0, 0, min(crop.size), min(crop.size)))
    for size in (16, 32, 48):
        crop.resize((size, size), Image.LANCZOS).save(OUT / f"favicon-{size}.png", optimize=True)
    crop.resize((48, 48), Image.LANCZOS).save(
        OUT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    print("Recursos generados en", OUT)


if __name__ == "__main__":
    default = Path(__file__).resolve().parent / "logo-master.jpg"
    if len(sys.argv) > 2:
        raise SystemExit(__doc__)
    main(sys.argv[1] if len(sys.argv) == 2 else str(default))

