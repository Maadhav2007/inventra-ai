#!/usr/bin/env bash
set -euo pipefail

# Optional automatic Alembic migration on container startup
if [[ "${RUN_MIGRATIONS_ON_START:-true}" == "true" ]]; then
  echo "[INVENTRA AI] Running database migrations..."
  alembic upgrade head || echo "[INVENTRA AI] Alembic upgrade skipped or already current."
fi

PORT="${PORT:-8000}"
WORKERS="${WEB_CONCURRENCY:-2}"

echo "[INVENTRA AI] Starting Gunicorn/Uvicorn on port ${PORT} with ${WORKERS} worker(s)..."
exec gunicorn app.main:app \
  --worker-class uvicorn.workers.UvicornWorker \
  --workers "${WORKERS}" \
  --bind "0.0.0.0:${PORT}" \
  --timeout 120 \
  --graceful-timeout 30 \
  --access-logfile - \
  --error-logfile -
