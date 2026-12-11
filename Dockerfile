# syntax=docker/dockerfile:1

# ---- web UI -------------------------------------------------------------
FROM node:22-alpine AS ui
WORKDIR /ui
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- server -------------------------------------------------------------
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    CMWEB_HOST=0.0.0.0 \
    CMWEB_PORT=8080 \
    CMWEB_STATIC_DIR=/app/static

WORKDIR /src
COPY backend/pyproject.toml ./
COPY backend/src ./src
COPY backend/vendor ./vendor
# vendor/ holds the chartmuseumcli wheel (the shared ChartMuseum client), so the build
# does not need it to be published on PyPI.
RUN pip install --find-links ./vendor . && rm -rf /src

COPY --from=ui /ui/dist /app/static
RUN useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin cmweb
USER 10001
WORKDIR /app
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request,sys; urllib.request.urlopen('http://127.0.0.1:8080/healthz', timeout=2)" || exit 1
CMD ["chartmuseum-web"]
