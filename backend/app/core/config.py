from functools import lru_cache
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_NAME: str = "INVENTRA AI"
    APP_ENV: str = "development"  # development | staging | production
    APP_DEBUG: bool = False
    LOG_LEVEL: str = "INFO"
    API_V1_PREFIX: str = "/api/v1"

    # Public URLs (set in cloud env vars)
    FRONTEND_URL: str = "http://localhost:5173"
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"
    CORS_ALLOW_ORIGIN_REGEX: str = ""

    # Security & JWT
    SECRET_KEY: str = "dev-only-change-me-in-env-file-inventra-ai"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 14
    PASSWORD_RESET_EXPIRE_MINUTES: int = 60
    INVITATION_EXPIRE_DAYS: int = 7
    COOKIE_SECURE: bool = False  # Set true in production HTTPS
    COOKIE_SAMESITE: str = "lax"  # lax | none (use none + secure=true for cross-site cookies)

    # Rate Limiting (requests per window)
    RATE_LIMIT_ENABLED: bool = True
    AUTH_RATE_LIMIT_PER_MINUTE: int = 20
    API_RATE_LIMIT_PER_MINUTE: int = 240

    # Database (MySQL 8+ managed service in production)
    DATABASE_URL: str = (
        "mysql+pymysql://stockwise_user:CHANGE_ME@127.0.0.1:3306/stockwise_ai?charset=utf8mb4"
    )
    DB_ECHO: bool = False
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 20
    DB_SSL_CA: str = ""  # Optional CA certificate path for managed MySQL TLS
    AUTO_CREATE_TABLES: bool = True  # Set false when strictly using Alembic in prod

    # Private File Storage (local_private | s3)
    STORAGE_PROVIDER: str = "local_private"
    UPLOAD_DIR: str = "private_storage"
    MAX_UPLOAD_SIZE_MB: int = 20
    ML_ARTIFACTS_DIR: str = "ml_artifacts"

    # S3-Compatible Private Object Storage (AWS S3 / Cloudflare R2 / Backblaze B2)
    S3_BUCKET_NAME: str = ""
    S3_REGION: str = "auto"
    S3_ENDPOINT_URL: str = ""
    S3_ACCESS_KEY_ID: str = ""
    S3_SECRET_ACCESS_KEY: str = ""
    S3_SIGNED_URL_EXPIRE_SECONDS: int = 900

    # Optional SMTP for Email Verification, Password Reset & Invitations
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = ""
    SMTP_USE_TLS: bool = True

    # Expiry Defaults
    DEFAULT_EXPIRY_WARNING_DAYS: int = 30
    DEFAULT_EXPIRY_CRITICAL_DAYS: int = 7

    # Optional LLM integration for Natural Language Inventory Assistant
    LLM_PROVIDER: str = ""
    LLM_API_KEY: str = ""
    LLM_BASE_URL: str = ""
    LLM_MODEL: str = ""

    # Optional external FX API integration
    EXTERNAL_FX_API_URL: str = ""
    EXTERNAL_FX_API_KEY: str = ""
    EXTERNAL_WEBHOOK_TIMEOUT_SECONDS: int = 10

    # Optional external barcode product lookup (defaults to documented OpenFoodFacts public v2 API)
    EXTERNAL_BARCODE_LOOKUP_ENABLED: bool = True
    EXTERNAL_BARCODE_API_URL: str = "https://world.openfoodfacts.org/api/v2/product"

    # Optional demo data flag (disabled by default in production)
    ALLOW_DEMO_DATA_IMPORT: bool = True

    @property
    def is_production(self) -> bool:
        return self.APP_ENV.lower() == "production"

    @property
    def cors_origins_list(self) -> List[str]:
        origins: List[str] = []
        for raw in self.CORS_ORIGINS.split(","):
            cleaned = raw.strip().rstrip("/")
            if cleaned and cleaned not in origins:
                origins.append(cleaned)
        if self.FRONTEND_URL:
            cleaned_fe = self.FRONTEND_URL.strip().rstrip("/")
            if cleaned_fe and cleaned_fe not in origins:
                origins.append(cleaned_fe)
        return origins

    @property
    def upload_path(self) -> Path:
        p = Path(self.UPLOAD_DIR).resolve()
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def ml_artifacts_path(self) -> Path:
        p = Path(self.ML_ARTIFACTS_DIR).resolve()
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def s3_configured(self) -> bool:
        return bool(
            self.STORAGE_PROVIDER.lower() == "s3"
            and self.S3_BUCKET_NAME
            and self.S3_ACCESS_KEY_ID
            and self.S3_SECRET_ACCESS_KEY
        )

    @property
    def smtp_configured(self) -> bool:
        return bool(self.SMTP_HOST and self.SMTP_FROM_EMAIL)


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
