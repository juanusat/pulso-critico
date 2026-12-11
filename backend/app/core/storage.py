"""Cliente S3 (MinIO) con boto3. Las llamadas bloqueantes corren en un hilo aparte."""
import asyncio
import json
from functools import lru_cache
from typing import Any

import boto3
from botocore.client import Config
from botocore.exceptions import ClientError

from app.core.config import get_settings


@lru_cache
def _client() -> Any:
    s = get_settings()
    return boto3.client(
        "s3",
        endpoint_url=f"http://{s.minio_endpoint}",
        aws_access_key_id=s.minio_root_user,
        aws_secret_access_key=s.minio_root_password,
        region_name="us-east-1",
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                      connect_timeout=5, read_timeout=15, retries={"max_attempts": 2}),
    )


def _ensure_bucket() -> None:
    s = get_settings()
    client = _client()
    try:
        client.head_bucket(Bucket=s.minio_bucket)
    except ClientError:
        client.create_bucket(Bucket=s.minio_bucket)
    # Lectura anónima de objetos: MinIO solo escucha en 127.0.0.1 y en la red interna.
    # El acceso público pasa por Nginx, que bloquea todo método distinto de GET/HEAD.
    policy = {
        "Version": "2012-10-17",
        "Statement": [{
            "Effect": "Allow", "Principal": {"AWS": ["*"]},
            "Action": ["s3:GetObject"], "Resource": [f"arn:aws:s3:::{s.minio_bucket}/*"],
        }],
    }
    client.put_bucket_policy(Bucket=s.minio_bucket, Policy=json.dumps(policy))


async def ensure_bucket() -> None:
    await asyncio.to_thread(_ensure_bucket)


async def upload_bytes(key: str, data: bytes, content_type: str = "image/webp") -> None:
    await asyncio.to_thread(
        lambda: _client().put_object(
            Bucket=get_settings().minio_bucket, Key=key, Body=data, ContentType=content_type,
            CacheControl="public, max-age=86400, immutable",
        )
    )


async def download_bytes(key: str) -> bytes:
    def _get() -> bytes:
        obj = _client().get_object(Bucket=get_settings().minio_bucket, Key=key)
        return bytes(obj["Body"].read())

    return await asyncio.to_thread(_get)


async def delete_object(key: str) -> None:
    await asyncio.to_thread(
        lambda: _client().delete_object(Bucket=get_settings().minio_bucket, Key=key)
    )

