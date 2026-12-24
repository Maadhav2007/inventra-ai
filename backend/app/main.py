import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api import ai_analytics, auth, catalog, dashboard, inventory, public, transactions
from app.core.config import settings
from app.core.middleware import (
    RateLimitMiddleware,
    SecurityHeadersMiddleware,
    StructuredLoggingMiddleware,
    configure_logging,
)
from app.database.bootstrap import ensure_system_metadata
from app.database.session import Base, SessionLocal, engine
import app.models  # noqa: F401 - register all ORM tables

configure_logging()
logger = logging.getLogger("inventra.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        if settings.AUTO_CREATE_TABLES:
            Base.metadata.create_all(bind=engine)
        db = SessionLocal()
        try:
            ensure_system_metadata(db)
        finally:
            db.close()
        logger.info("INVENTRA AI initialized (%s mode).", settings.APP_ENV)
    except Exception as exc:
        logger.warning("Startup DB initialization warning: %s", type(exc).__name__)
    yield


app = FastAPI(
    title="INVENTRA AI API",
    description="Smart Inventory Management. Intelligent Business Decisions. Multi-Tenant AI Inventory & Predictive Analytics API.",
    version="2.1.0",
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc" if not settings.is_production else None,
)

app.add_middleware(StructuredLoggingMiddleware)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(SecurityHeadersMiddleware)

cors_kwargs: dict = {
    "allow_origins": settings.cors_origins_list,
    "allow_credentials": True,
    "allow_methods": ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    "allow_headers": ["Authorization", "Content-Type", "X-Request-ID"],
}
if settings.CORS_ALLOW_ORIGIN_REGEX:
    cors_kwargs["allow_origin_regex"] = settings.CORS_ALLOW_ORIGIN_REGEX

app.add_middleware(CORSMiddleware, **cors_kwargs)

# NOTE: Private file uploads are intentionally NOT mounted publicly.
prefix = settings.API_V1_PREFIX
app.include_router(public.router, prefix=prefix)
app.include_router(auth.router, prefix=prefix)
app.include_router(catalog.router, prefix=prefix)
app.include_router(inventory.router, prefix=prefix)
app.include_router(transactions.router, prefix=prefix)
app.include_router(ai_analytics.router, prefix=prefix)
app.include_router(dashboard.router, prefix=prefix)


@app.get("/health")
def health_check():
    return {"status": "ok", "app": settings.APP_NAME, "env": settings.APP_ENV, "version": "2.1.0"}


@app.get("/ready")
def readiness_check():
    db = SessionLocal()
    try:
        db.execute(text("SELECT 1"))
        return {"status": "ready", "database": "connected"}
    except Exception:
        return JSONResponse(status_code=503, content={"status": "unavailable", "database": "disconnected"})
    finally:
        db.close()
