# trixie (Debian 13): its postgresql-client is 17, the version Supabase runs; pg_dump refuses a server newer than itself
FROM python:3.12-slim-trixie
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
# pg_dump for the scheduler's daily backup
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN useradd -m app && mkdir -p /app/storage /app/backups && chown -R app /app
USER app
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && python -m app.seed.seed && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --no-proxy-headers --ws-max-size 65536 --timeout-graceful-shutdown 20"]
