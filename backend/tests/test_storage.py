import httpx

from app.core import storage
from app.core.config import get_settings
from app.services.image_service import build_media_key, process_image
from tests.test_image_service import make_image


async def test_subida_descarga_y_acceso_anonimo_solo_lectura():
    await storage.ensure_bucket()
    key = build_media_key()
    data = process_image(make_image(size=(400, 300))).data
    await storage.upload_bytes(key, data)
    try:
        assert await storage.download_bytes(key) == data

        url = f"http://{get_settings().minio_endpoint}/{get_settings().minio_bucket}/{key}"
        async with httpx.AsyncClient() as http:
            assert (await http.get(url)).content == data
            assert (await http.head(url)).status_code == 200
            assert (await http.put(url, content=b"x")).status_code == 403
            assert (await http.delete(url)).status_code == 403
    finally:
        await storage.delete_object(key)

