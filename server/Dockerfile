FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.11.8 /uv /usr/local/bin/uv
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 UV_LINK_MODE=copy
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY jevoodle ./jevoodle
COPY data ./data
RUN useradd --create-home --uid 10001 jevoodle && chown -R jevoodle:jevoodle /app
USER 10001
EXPOSE 8080
CMD ["/app/.venv/bin/uvicorn", "jevoodle.app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-access-log", "--timeout-graceful-shutdown", "8"]
