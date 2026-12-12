"""Cliente Amazon S3 con boto3. Las llamadas bloqueantes corren en un hilo aparte.

Las credenciales salen de AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY. El bucket ya existe en AWS:
la aplicación no lo crea ni modifica su política (la lectura pública de `/media/*` se configura allí).
"""
import asyncio
from functools import lru_cache
from typing import Any

import boto3
from botocore.client import Config

from app.core.config import get_settings


@lru_cache
def _client() -> Any:
    s = get_settings()
    return boto3.client(
        "s3",
        aws_access_key_id=s.aws_access_key_id or None,
        aws_secret_access_key=s.aws_secret_access_key or None,
        region_name=s.aws_region,
        config=Config(signature_version="s3v4", connect_timeout=5, read_timeout=15,
                      retries={"max_attempts": 2}),
    )


def _ensure_bucket() -> None:
    _client().head_bucket(Bucket=get_settings().s3_bucket)


async def ensure_bucket() -> None:
    """Verifica que el bucket exista y que las credenciales tengan acceso. Lanza ClientError si no."""
    await asyncio.to_thread(_ensure_bucket)


async def upload_bytes(key: str, data: bytes, content_type: str = "image/webp") -> None:
    await asyncio.to_thread(
        lambda: _client().put_object(
            Bucket=get_settings().s3_bucket, Key=key, Body=data, ContentType=content_type,
            CacheControl="public, max-age=86400, immutable",
        )
    )


async def download_bytes(key: str) -> bytes:
    def _get() -> bytes:
        obj = _client().get_object(Bucket=get_settings().s3_bucket, Key=key)
        return bytes(obj["Body"].read())

    return await asyncio.to_thread(_get)


async def delete_object(key: str) -> None:
    await asyncio.to_thread(
        lambda: _client().delete_object(Bucket=get_settings().s3_bucket, Key=key)
    )
