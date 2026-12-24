import ssl
from typing import Tuple
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from app.core.config import settings


def normalize_database_url(raw_url: str, ssl_ca: str = "") -> Tuple[str, dict]:
    """
    Normalizes managed cloud MySQL connection URLs (Railway, Aiven, DigitalOcean, etc.)
    for SQLAlchemy + PyMySQL compatibility:
    - Converts mysql:// / mysql2:// to mysql+pymysql://
    - Ensures charset=utf8mb4 for MySQL URLs
    - Translates ssl-mode / ssl_mode / ssl query params into PyMySQL connect_args["ssl"]
      instead of passing unsupported keywords to PyMySQL.connect().
    """
    url = (raw_url or "").strip()
    connect_args: dict = {}

    if url.startswith("sqlite"):
        connect_args["check_same_thread"] = False
        return url, connect_args

    if url.startswith("mysql://"):
        url = "mysql+pymysql://" + url[len("mysql://") :]
    elif url.startswith("mysql2://"):
        url = "mysql+pymysql://" + url[len("mysql2://") :]

    parsed = urlparse(url)
    query_pairs = parse_qsl(parsed.query, keep_blank_values=True)
    clean_pairs: list[tuple[str, str]] = []
    has_charset = False
    ssl_required = False
    ssl_verify = False

    for k, v in query_pairs:
        kl = k.lower()
        vl = v.lower()
        if kl == "charset":
            has_charset = True
            clean_pairs.append((k, v))
        elif kl in ("ssl-mode", "ssl_mode", "sslmode"):
            if vl in ("required", "verify_ca", "verify_identity", "true", "1"):
                ssl_required = True
            if vl in ("verify_ca", "verify_identity"):
                ssl_verify = True
            # Strip param so PyMySQL does not raise TypeError
        elif kl == "ssl":
            if vl in ("true", "1", "required"):
                ssl_required = True
            # Strip param so PyMySQL does not raise TypeError
        else:
            clean_pairs.append((k, v))

    if parsed.scheme.startswith("mysql") and not has_charset:
        clean_pairs.append(("charset", "utf8mb4"))

    normalized = urlunparse(parsed._replace(query=urlencode(clean_pairs)))

    if ssl_ca:
        connect_args["ssl"] = {"ca": ssl_ca}
    elif ssl_required:
        if ssl_verify:
            connect_args["ssl"] = ssl.create_default_context()
        else:
            # Managed MySQL providers often present self-signed CA certs when ssl-mode=REQUIRED
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            connect_args["ssl"] = ctx

    return normalized, connect_args


def _build_engine():
    url, connect_args = normalize_database_url(settings.DATABASE_URL, settings.DB_SSL_CA)
    engine_kwargs: dict = {
        "echo": settings.DB_ECHO,
        "pool_pre_ping": True,
    }
    if not url.startswith("sqlite"):
        engine_kwargs["pool_recycle"] = 1800
        engine_kwargs["pool_size"] = settings.DB_POOL_SIZE
        engine_kwargs["max_overflow"] = settings.DB_MAX_OVERFLOW
    return create_engine(url, connect_args=connect_args, **engine_kwargs)


engine = _build_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
