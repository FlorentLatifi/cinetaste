# ---- build ---------------------------------------------------------------
# Wheels are built here so the runtime image ships no compilers.
FROM python:3.13-slim AS build

WORKDIR /app
ENV PIP_DISABLE_PIP_VERSION_CHECK=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN python -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir -r requirements.txt

# ---- runtime -------------------------------------------------------------
FROM python:3.13-slim AS runtime

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    PORT=8000 \
    WEB_CONCURRENCY=2

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    && rm -rf /var/lib/apt/lists/* \
    && adduser --disabled-password --gecos "" appuser

COPY --from=build /opt/venv /opt/venv
COPY --chown=appuser:appuser . .

# PYTHONDONTWRITEBYTECODE stops the app caching its own bytecode, so compile it
# here once instead of on every start. The dependencies' is built with the wheel.
RUN chmod +x /app/entrypoint.sh && python -m compileall -q app alembic
USER appuser

EXPOSE 8000

# /health, not /ready: restarting this container does not fix a database, and a
# /ready probe every 30 s keeps a scale-to-zero database (Neon) running all day.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/api/v1/health" || exit 1

CMD ["/app/entrypoint.sh"]
