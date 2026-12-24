import json
import logging
import time
import uuid
from collections import defaultdict, deque
from typing import Callable

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import settings

logger = logging.getLogger("inventra.api")


def configure_logging() -> None:
    level = getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO)
    logging.basicConfig(
        level=level,
        format="%(message)s",
    )


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Adds OWASP-recommended HTTP security headers to every API response."""

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(self), microphone=(), geolocation=()")
        response.headers.setdefault("X-XSS-Protection", "1; mode=block")
        if settings.is_production:
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload"
            )
        return response


class RateLimitMiddleware(BaseHTTPMiddleware):
    """
    Sliding-window in-memory IP rate limiter.
    Stricter limits on authentication endpoints to mitigate brute-force and credential stuffing.
    Note: For multi-replica deployments, swap backing store to Redis.
    """

    def __init__(self, app) -> None:
        super().__init__(app)
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        if not settings.RATE_LIMIT_ENABLED:
            return await call_next(request)

        path = request.url.path
        if path in ("/health", "/ready"):
            return await call_next(request)

        # Honor reverse proxy forwarding header on Render/Railway/Vercel
        forwarded = request.headers.get("x-forwarded-for", "")
        client_ip = forwarded.split(",")[0].strip() if forwarded else (
            request.client.host if request.client else "unknown"
        )

        is_auth = any(
            p in path
            for p in (
                "/auth/login",
                "/auth/register",
                "/auth/password-reset",
                "/auth/forgot-password",
                "/auth/refresh",
            )
        )
        limit = settings.AUTH_RATE_LIMIT_PER_MINUTE if is_auth else settings.API_RATE_LIMIT_PER_MINUTE
        bucket = f"{'auth' if is_auth else 'api'}:{client_ip}"
        now = time.monotonic()
        window = 60.0

        q = self._hits[bucket]
        while q and now - q[0] > window:
            q.popleft()

        if len(q) >= limit:
            retry_after = max(1, int(window - (now - q[0])))
            return JSONResponse(
                status_code=429,
                content={"detail": "Too many requests. Please wait and try again."},
                headers={"Retry-After": str(retry_after)},
            )

        q.append(now)
        return await call_next(request)


class StructuredLoggingMiddleware(BaseHTTPMiddleware):
    """Logs JSON-structured request telemetry with request IDs without exposing secrets/bodies."""

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        req_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:16]
        start = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            duration_ms = round((time.perf_counter() - start) * 1000, 2)
            logger.exception(
                json.dumps(
                    {
                        "event": "http_unhandled_error",
                        "request_id": req_id,
                        "method": request.method,
                        "path": request.url.path,
                        "duration_ms": duration_ms,
                    }
                )
            )
            return JSONResponse(
                status_code=500,
                content={
                    "detail": "An unexpected internal error occurred. Please contact support with the request ID.",
                    "request_id": req_id,
                },
                headers={"X-Request-ID": req_id},
            )

        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        response.headers["X-Request-ID"] = req_id
        if request.url.path not in ("/health", "/ready"):
            logger.info(
                json.dumps(
                    {
                        "event": "http_request",
                        "request_id": req_id,
                        "method": request.method,
                        "path": request.url.path,
                        "status_code": response.status_code,
                        "duration_ms": duration_ms,
                    }
                )
            )
        return response
