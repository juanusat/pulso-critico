"""Prueba de integración contra S3 real: se omite si no hay credenciales AWS configuradas."""
import pytest

from app.core import storage
from app.core.config import get_settings
from app.services.image_service import build_media_key, process_image
from tests.test_image_service import make_image

pytestmark = pytest.mark.skipif(
    not get_settings().aws_access_key_id or get_settings().aws_access_key_id.startswith("TU_"),
    reason="Requiere AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY reales en .env",
)


async def test_subida_descarga_y_borrado_en_s3():
    await storage.ensure_bucket()
    key = f"tests/{build_media_key()}"
    data = process_image(make_image(size=(400, 300))).data
    await storage.upload_bytes(key, data)
    try:
        assert await storage.download_bytes(key) == data
    finally:
        await storage.delete_object(key)
