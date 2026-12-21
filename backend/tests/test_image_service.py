import io

import pytest
from PIL import Image

from app.services.image_service import (
    ImageValidationError,
    build_media_key,
    hamming_distance,
    is_visual_duplicate,
    process_image,
)


def make_image(fmt: str = "JPEG", size: tuple[int, int] = (2000, 1500), exif: bool = False,
               color: tuple[int, int, int] = (200, 60, 30)) -> bytes:
    img = Image.new("RGB", size, color)
    # Patrón para que el pHash no sea trivial
    for x in range(0, size[0], 40):
        for y in range(0, size[1], 40):
            if (x // 40 + y // 40) % 2:
                img.paste((20, 20, 20), (x, y, x + 20, y + 20))
    buf = io.BytesIO()
    kwargs = {}
    if exif:
        e = Image.Exif()
        e[0x010F] = "CamaraSecreta"  # Make
        e[0x0112] = 1
        kwargs["exif"] = e.tobytes()
    img.save(buf, format=fmt, **kwargs)
    return buf.getvalue()


def test_reencoda_a_webp_y_limita_lado_mayor():
    out = process_image(make_image())
    assert out.data[:4] == b"RIFF" and out.data[8:12] == b"WEBP"
    assert max(out.width, out.height) == 1280
    assert len(out.phash) == 16


def test_elimina_exif():
    out = process_image(make_image(exif=True))
    with Image.open(io.BytesIO(out.data)) as img:
        assert not img.getexif()
        assert b"CamaraSecreta" not in out.data


@pytest.mark.parametrize("fmt", ["JPEG", "PNG", "WEBP"])
def test_acepta_formatos_permitidos(fmt: str):
    assert process_image(make_image(fmt, (300, 200))).width == 300


def test_rechaza_archivo_que_no_es_imagen_aunque_diga_ser_jpg():
    with pytest.raises(ImageValidationError, match="Formato no permitido"):
        process_image(b"%PDF-1.4 esto no es una imagen")


def test_rechaza_cabecera_valida_con_cuerpo_corrupto():
    with pytest.raises(ImageValidationError, match="dañada"):
        process_image(b"\xff\xd8\xff\xe0" + b"basura" * 50)


def test_rechaza_gif_y_vacio_y_exceso_de_peso():
    buf = io.BytesIO()
    Image.new("RGB", (10, 10)).save(buf, format="GIF")
    with pytest.raises(ImageValidationError):
        process_image(buf.getvalue())
    with pytest.raises(ImageValidationError):
        process_image(b"")
    with pytest.raises(ImageValidationError, match="tamaño máximo"):
        process_image(b"\xff\xd8\xff" + b"0" * (3 * 1024 * 1024))


def _smooth(size: tuple[int, int], invert: bool = False) -> bytes:
    """Imagen con estructura de baja frecuencia (como una foto real), a diferencia de un tablero."""
    from PIL import ImageChops, ImageDraw

    base = Image.linear_gradient("L").resize(size)
    img = Image.merge("RGB", (base, ImageChops.invert(base), base.rotate(90)))
    draw = ImageDraw.Draw(img)
    draw.ellipse((size[0] // 5, size[1] // 4, size[0] // 2, size[1] // 2), fill=(250, 250, 30))
    if invert:
        img = ImageChops.invert(img.transpose(Image.Transpose.FLIP_LEFT_RIGHT))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return buf.getvalue()


def test_hamming_y_umbral_de_duplicado():
    base = process_image(_smooth((1600, 1200))).phash
    resized = process_image(_smooth((800, 600))).phash  # misma escena, otra resolución
    assert is_visual_duplicate(base, resized)
    other = process_image(_smooth((1600, 1200), invert=True)).phash
    assert not is_visual_duplicate(base, other)
    assert hamming_distance("0" * 16, "f" * 16) == 64
    assert hamming_distance("0" * 16, "0" * 15 + "7") == 3
    assert is_visual_duplicate("0" * 16, "0" * 15 + "7") is True          # 3 bits
    assert is_visual_duplicate("0" * 16, "0" * 14 + "7f") is False        # 7 bits, > 6
    assert is_visual_duplicate("0" * 16, "0" * 14 + "3f") is True          # 6 bits, <= 6


def test_clave_de_objeto():
    assert build_media_key().endswith(".webp")

