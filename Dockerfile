# 의존성 설치 단계: 빌드 도구를 최종 이미지에 남기지 않는다.
FROM python:3.12-slim AS builder

COPY --from=ghcr.io/astral-sh/uv:0.12.16 /uv /usr/local/bin/uv

ENV UV_PYTHON_DOWNLOADS=never \
    UV_LINK_MODE=copy

WORKDIR /app
COPY pyproject.toml uv.lock .python-version ./
COPY vendor/*.whl ./vendor/
RUN uv sync --frozen --no-dev --group analysis
RUN .venv/bin/python -c "import nltk; nltk.download('cmudict',download_dir='/app/nltk_data',raise_on_error=True)"

# 실행 단계
FROM python:3.12-slim

RUN useradd --create-home --uid 1000 malbom

WORKDIR /app
COPY --from=builder /app/.venv /app/.venv
ENV NLTK_DATA=/app/nltk_data
COPY --from=builder /app/nltk_data /app/nltk_data
COPY alembic.ini ./
COPY app ./app
COPY migrations ./migrations
COPY scripts/provision_institution.py scripts/provision_gift.py ./scripts/
COPY avatar/server/data/words.json ./avatar/server/data/words.json

ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

USER malbom
EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
