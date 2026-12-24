FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# Install minimal system dependencies for mysql/cryptography/xgboost
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libffi-dev \
    libgomp1 \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Built from repository root (works out-of-the-box on Railway without changing Root Directory)
COPY backend/requirements.txt .
RUN pip install --upgrade pip && pip install -r requirements.txt

COPY backend/ .

# Normalize LF endings, create non-root runtime user, and prepare private directories
RUN sed -i 's/\r$//' /app/start.sh \
    && useradd --create-home --shell /bin/bash appuser \
    && mkdir -p /app/private_storage /app/ml_artifacts \
    && chown -R appuser:appuser /app \
    && chmod +x /app/start.sh

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS http://127.0.0.1:${PORT:-8000}/health || exit 1

CMD ["./start.sh"]
