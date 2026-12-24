"""
Private organisation-scoped file storage abstraction.
Supports:
- local_private: files saved outside public static mounts; served exclusively via authenticated,
  organisation-checked API routes with strict path-traversal guards.
- s3: private AWS S3 / Cloudflare R2 / Backblaze B2 object storage using signed URLs.
"""
from __future__ import annotations

import logging
import re
import uuid
from pathlib import Path
from typing import Optional

from app.core.config import settings

logger = logging.getLogger("inventra.storage")

_SAFE_SEGMENT_RE = re.compile(r"[^a-zA-Z0-9._-]")


def _sanitize_ext(filename: str) -> str:
    ext = Path(filename or "").suffix.lower()
    ext = _SAFE_SEGMENT_RE.sub("", ext)
    return ext if ext.startswith(".") and len(ext) <= 10 else ""


def build_storage_key(organization_id: int, category: str, original_filename: str) -> str:
    safe_cat = _SAFE_SEGMENT_RE.sub("", category.lower()) or "files"
    ext = _sanitize_ext(original_filename)
    return f"org_{int(organization_id)}/{safe_cat}/{uuid.uuid4().hex}{ext}"


def _s3_client():
    import boto3

    kwargs = {
        "aws_access_key_id": settings.S3_ACCESS_KEY_ID,
        "aws_secret_access_key": settings.S3_SECRET_ACCESS_KEY,
        "region_name": settings.S3_REGION or "auto",
    }
    if settings.S3_ENDPOINT_URL:
        kwargs["endpoint_url"] = settings.S3_ENDPOINT_URL
    return boto3.client("s3", **kwargs)


def save_bytes(
    *,
    organization_id: int,
    category: str,
    original_filename: str,
    data: bytes,
    content_type: str = "application/octet-stream",
) -> str:
    """Stores bytes privately scoped to organization_id and returns opaque storage key."""
    key = build_storage_key(organization_id, category, original_filename)

    if settings.s3_configured:
        client = _s3_client()
        client.put_object(
            Bucket=settings.S3_BUCKET_NAME,
            Key=key,
            Body=data,
            ContentType=content_type,
        )
        return f"s3://{key}"

    base = settings.upload_path.resolve()
    dest = (base / key).resolve()
    if not str(dest).startswith(str(base)):
        raise ValueError("Invalid storage destination (path traversal blocked).")
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)
    return key


def read_bytes(storage_key: str, *, organization_id: int) -> bytes:
    """Reads bytes ONLY if storage_key belongs to organization_id."""
    raw_key = storage_key.removeprefix("s3://")
    expected_prefix = f"org_{int(organization_id)}/"
    if not raw_key.startswith(expected_prefix) or ".." in raw_key:
        raise PermissionError("Access denied to requested file.")

    if storage_key.startswith("s3://") or settings.s3_configured:
        if not settings.s3_configured:
            raise RuntimeError("S3 storage is not configured on this server.")
        client = _s3_client()
        obj = client.get_object(Bucket=settings.S3_BUCKET_NAME, Key=raw_key)
        return obj["Body"].read()

    base = settings.upload_path.resolve()
    target = (base / raw_key).resolve()
    if not str(target).startswith(str(base)) or not target.exists():
        raise FileNotFoundError("Stored file not found.")
    return target.read_bytes()


def get_signed_download_url(storage_key: str, *, organization_id: int) -> Optional[str]:
    """Returns a short-lived signed URL for S3/R2 private objects, or None for local_private."""
    raw_key = storage_key.removeprefix("s3://")
    if not raw_key.startswith(f"org_{int(organization_id)}/"):
        raise PermissionError("Access denied to requested file.")
    if storage_key.startswith("s3://") and settings.s3_configured:
        client = _s3_client()
        return client.generate_presigned_url(
            "get_object",
            Params={"Bucket": settings.S3_BUCKET_NAME, "Key": raw_key},
            ExpiresIn=settings.S3_SIGNED_URL_EXPIRE_SECONDS,
        )
    return None


def delete_object(storage_key: str, *, organization_id: int) -> None:
    raw_key = storage_key.removeprefix("s3://")
    if not raw_key.startswith(f"org_{int(organization_id)}/"):
        return
    try:
        if storage_key.startswith("s3://") and settings.s3_configured:
            client = _s3_client()
            client.delete_object(Bucket=settings.S3_BUCKET_NAME, Key=raw_key)
        else:
            base = settings.upload_path.resolve()
            target = (base / raw_key).resolve()
            if str(target).startswith(str(base)) and target.exists():
                target.unlink(missing_ok=True)
    except Exception as exc:
        logger.warning("Failed to delete storage key %s: %s", raw_key, exc)


def storage_status() -> dict:
    if settings.s3_configured:
        return {
            "provider": "s3",
            "status": "configured",
            "bucket": settings.S3_BUCKET_NAME,
            "signed_urls": True,
        }
    return {
        "provider": "local_private",
        "status": "active_local_private",
        "note": (
            "Files are stored privately outside public static folders and served only via "
            "authenticated organisation-scoped API routes. Configure S3_BUCKET_NAME, "
            "S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY for persistent cloud object storage."
        ),
        "signed_urls": False,
    }
