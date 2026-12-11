"""HTTP API and static web UI.

All routes under /api/cm/ talk to the ChartMuseum endpoint selected by the X-CM-* headers
(see connection.py).
"""

from __future__ import annotations

import hashlib
import logging
from typing import Any, Dict, Optional
from urllib.parse import quote

import requests
import urllib3
from chartmuseumcli.client import ChartMuseumError, ChartNotFoundError
from chartmuseumcli.packaging import ChartPackageError, read_chart_metadata
from fastapi import Depends, FastAPI, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import UploadFile

from ._version import __version__
from .config import Settings
from .connection import RepoClient, make_client, resolve_target
from .errors import ApiError, translate
from .folder import package_folder
from .packages import Package, PackageCache, compare_files, file_payload, index_package

log = logging.getLogger("chartmuseumweb")

CSRF_HEADER = "x-requested-with"
CSRF_VALUE = "chartmuseum-web"
_SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
_CSP = (
    "default-src 'self'; img-src 'self' data: https: http:; style-src 'self' 'unsafe-inline'; "
    "script-src 'self'; connect-src 'self'; font-src 'self' data:; object-src 'none'; "
    "base-uri 'self'; frame-ancestors 'self'"
)
_TRUE = {"1", "true", "yes", "on"}


def _attachment(filename: str) -> str:
    ascii_name = "".join(c if c.isascii() and c not in '"\\' else "_" for c in filename)
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename)}"


def create_app(settings: Optional[Settings] = None) -> FastAPI:
    settings = settings or Settings.from_env()
    if settings.default_insecure:
        urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
    cache = PackageCache(settings.cache_mb * 1024 * 1024)
    max_upload = settings.max_upload_mb * 1024 * 1024

    app = FastAPI(
        title="ChartMuseum Web",
        version=__version__,
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
        swagger_ui_oauth2_redirect_url="/api/docs/oauth2-redirect",
    )
    app.state.settings = settings
    app.state.cache = cache

    # ------------------------------------------------------------------ middleware & errors

    @app.middleware("http")
    async def guard(request: Request, call_next: Any) -> Response:
        path = request.url.path
        if (
            path.startswith("/api/")
            and request.method not in _SAFE_METHODS
            and request.headers.get(CSRF_HEADER) != CSRF_VALUE
        ):
            return JSONResponse(
                {"error": f"Missing header X-Requested-With: {CSRF_VALUE}.", "code": "csrf"},
                status_code=403,
            )
        response: Response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        if not path.startswith("/api/docs"):
            response.headers.setdefault("Content-Security-Policy", _CSP)
        if path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        elif "/assets/" in path:
            response.headers.setdefault("Cache-Control", "public, max-age=31536000, immutable")
        else:
            response.headers.setdefault("Cache-Control", "no-cache")
        return response

    @app.exception_handler(ApiError)
    async def _api_error(request: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse({"error": exc.message, "code": exc.code}, status_code=exc.status)

    @app.exception_handler(ChartPackageError)
    async def _package_error(request: Request, exc: ChartPackageError) -> JSONResponse:
        message = str(exc)
        return JSONResponse(
            {"error": message[:1].upper() + message[1:], "code": "invalid_chart"}, status_code=400
        )

    @app.exception_handler(ChartMuseumError)
    async def _cm_error(request: Request, exc: ChartMuseumError) -> JSONResponse:
        base_url = getattr(request.state, "cm_url", "ChartMuseum")
        has_credentials = getattr(request.state, "cm_has_credentials", False)
        status, code, message = translate(exc, base_url, has_credentials)
        if status >= 500:
            log.warning("%s %s -> %s: %s", request.method, request.url.path, status, message)
        return JSONResponse({"error": message, "code": code}, status_code=status)

    # ------------------------------------------------------------------ helpers

    def get_client(request: Request) -> RepoClient:
        target = resolve_target(request.headers, settings)
        request.state.cm_url = target.url
        if target.insecure:
            urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
        client = make_client(target, settings)
        request.state.cm_has_credentials = client.has_credentials
        return client

    def require_writable() -> None:
        if settings.read_only:
            raise ApiError(403, "This server is read-only: uploads and deletes are turned off.", "read_only")

    def load_package(client: RepoClient, name: str, version: str) -> Package:
        meta = client.get_chart_version(name, version)
        key = (
            client.base_url,
            client.repo,
            name,
            str(meta.get("version") or version),
            str(meta.get("digest") or meta.get("created") or ""),
        )
        package = cache.get(key)
        if package is None:
            filename, data = client.download_chart(name, version, meta)
            package = Package(filename, data, index_package(data), meta)
            cache.put(key, package)
        package.meta = meta
        return package

    async def read_upload(value: Any, what: str) -> bytes:
        if not isinstance(value, UploadFile):
            raise ApiError(400, f"Missing {what} file.", "bad_request")
        data = await value.read(max_upload + 1)
        if len(data) > max_upload:
            raise ApiError(
                413, f"{value.filename or what} is larger than {settings.max_upload_mb} MB.", "too_large"
            )
        return data

    # ------------------------------------------------------------------ server

    @app.get("/healthz", include_in_schema=False)
    def healthz() -> Dict[str, Any]:
        return {"ok": True}

    @app.get("/api/config")
    def config() -> Dict[str, Any]:
        default = None
        if settings.default_url:
            default = {
                "name": settings.default_name,
                "url": settings.default_url,
                "repo": settings.default_repo,
                "hasCredentials": bool(
                    settings.default_username or settings.default_token
                ),
            }
        return {
            "version": __version__,
            "readOnly": settings.read_only,
            "allowCustomUrls": settings.allow_custom_urls,
            "maxUploadMb": settings.max_upload_mb,
            "defaultEndpoint": default,
        }

    # ------------------------------------------------------------------ ChartMuseum: read

    @app.get("/api/cm/info")
    def info(client: RepoClient = Depends(get_client)) -> Dict[str, Any]:
        healthy: Optional[bool] = None
        try:
            healthy = client.health()
        except ChartMuseumError as exc:
            if isinstance(exc.__cause__, requests.RequestException):
                raise
            healthy = False
        server_version = None
        try:
            body = client._request("GET", "info").json()
            if isinstance(body, dict):
                server_version = body.get("version")
        except (ChartMuseumError, ValueError):
            pass
        charts = client.list_charts()
        versions = [v for vs in charts.values() for v in vs]
        created = [str(v.get("created")) for v in versions if v.get("created")]
        return {
            "url": client.base_url,
            "repo": client.repo,
            "repoUrl": client.repo_url,
            "healthy": healthy,
            "serverVersion": server_version,
            "charts": len(charts),
            "versions": len(versions),
            "lastUpdated": max(created) if created else None,
            "authenticated": client.has_credentials,
        }

    @app.get("/api/cm/charts")
    def list_charts(client: RepoClient = Depends(get_client)) -> Dict[str, Any]:
        return {"charts": client.list_charts()}

    @app.get("/api/cm/charts/{name}")
    def get_chart(name: str, client: RepoClient = Depends(get_client)) -> Dict[str, Any]:
        return {"name": name, "versions": client.get_chart(name)}

    @app.get("/api/cm/charts/{name}/{version}")
    def get_version(name: str, version: str, client: RepoClient = Depends(get_client)) -> Dict[str, Any]:
        return client.get_chart_version(name, version)

    @app.get("/api/cm/charts/{name}/{version}/files")
    def list_files(name: str, version: str, client: RepoClient = Depends(get_client)) -> Dict[str, Any]:
        package = load_package(client, name, version)
        return {
            "name": name,
            "version": version,
            "filename": package.filename,
            "size": len(package.data),
            "digest": hashlib.sha256(package.data).hexdigest(),
            "files": package.listing(),
        }

    @app.get("/api/cm/charts/{name}/{version}/file")
    def read_file(
        name: str,
        version: str,
        path: str = Query(..., min_length=1),
        client: RepoClient = Depends(get_client),
    ) -> Dict[str, Any]:
        package = load_package(client, name, version)
        file = package.files.get(path.strip().lstrip("/"))
        if file is None:
            raise ApiError(404, f"{path} is not in {name} {version}.", "not_found")
        return file_payload(file)

    @app.get("/api/cm/charts/{name}/{version}/download")
    def download(name: str, version: str, client: RepoClient = Depends(get_client)) -> Response:
        package = load_package(client, name, version)
        return Response(
            package.data,
            media_type="application/gzip",
            headers={"Content-Disposition": _attachment(package.filename)},
        )

    @app.get("/api/cm/charts/{name}/{version}/prov")
    def download_prov(name: str, version: str, client: RepoClient = Depends(get_client)) -> Response:
        meta = client.get_chart_version(name, version)
        filename = client.package_filename(name, version, meta) + ".prov"
        try:
            resp = client._request("GET", client.url_for(f"charts/{quote(filename)}"))
        except ChartNotFoundError:
            raise ApiError(404, f"{name} {version} has no provenance file.", "no_provenance") from None
        return Response(
            resp.content,
            media_type="application/octet-stream",
            headers={"Content-Disposition": _attachment(filename)},
        )

    @app.get("/api/cm/compare/{name}")
    def compare(
        name: str,
        from_version: str = Query(..., alias="from"),
        to_version: str = Query(..., alias="to"),
        client: RepoClient = Depends(get_client),
    ) -> Dict[str, Any]:
        old = load_package(client, name, from_version)
        new = load_package(client, name, to_version)
        return {"name": name, "from": old.meta, "to": new.meta, "files": compare_files(old, new)}

    @app.get("/api/cm/index")
    def index_yaml(client: RepoClient = Depends(get_client)) -> Dict[str, Any]:
        resp = client._request("GET", "index.yaml")
        return {"url": client.url_for("index.yaml"), "content": resp.text}

    # ------------------------------------------------------------------ ChartMuseum: write

    @app.post("/api/cm/inspect")
    async def inspect(request: Request, client: RepoClient = Depends(get_client)) -> Dict[str, Any]:
        form = await request.form(max_files=1, max_fields=5)
        upload = form.get("chart")
        data = await read_upload(upload, "chart")
        meta = read_chart_metadata(data)
        files = index_package(data)
        exists: Optional[bool] = None
        exists_error: Optional[str] = None
        try:
            exists = await run_in_threadpool(
                client.chart_version_exists, meta["name"], meta["version"]
            )
        except ChartMuseumError as exc:
            exists_error = translate(exc, client.base_url, client.has_credentials)[2]
        values = files.get("values.yaml")
        return {
            "filename": getattr(upload, "filename", None) or f"{meta['name']}-{meta['version']}.tgz",
            "size": len(data),
            "digest": hashlib.sha256(data).hexdigest(),
            "metadata": meta,
            "files": [
                {"path": f.path, "size": f.size} for f in files.values()
            ],
            "values": file_payload(values, limit=256 * 1024) if values else None,
            "exists": exists,
            "existsError": exists_error,
        }

    @app.post("/api/cm/charts", status_code=201)
    async def upload(request: Request, client: RepoClient = Depends(get_client)) -> Dict[str, Any]:
        require_writable()
        form = await request.form(max_files=2, max_fields=5)
        data = await read_upload(form.get("chart"), "chart")
        prov_field = form.get("prov")
        prov = await read_upload(prov_field, "provenance") if isinstance(prov_field, UploadFile) else None
        force = str(form.get("force") or "").strip().lower() in _TRUE
        meta = read_chart_metadata(data)
        name, version = meta["name"], meta["version"]
        await run_in_threadpool(
            client.upload_chart,
            data,
            filename=f"{name}-{version}.tgz",
            prov=prov,
            force=force,
        )
        log.info("uploaded %s %s to %s (force=%s)", name, version, client.repo_url, force)
        return {"saved": True, "name": name, "version": version, "provenance": prov is not None}

    @app.delete("/api/cm/charts/{name}/{version}")
    def delete(name: str, version: str, client: RepoClient = Depends(get_client)) -> Dict[str, Any]:
        require_writable()
        client.delete_chart_version(name, version)
        log.info("deleted %s %s from %s", name, version, client.repo_url)
        return {"deleted": True, "name": name, "version": version}

    # ------------------------------------------------------------------ chart folders

    @app.post("/api/package")
    async def package(request: Request) -> Response:
        form = await request.form(max_files=5000, max_fields=10000)
        files = form.getlist("files")
        paths = form.getlist("paths")
        if not files or len(files) != len(paths):
            raise ApiError(400, "Send one 'paths' value for every file in 'files'.", "bad_request")
        entries = []
        total = 0
        for upload_file, path in zip(files, paths):
            if not isinstance(upload_file, UploadFile) or not isinstance(path, str):
                raise ApiError(400, "Malformed folder upload.", "bad_request")
            data = await upload_file.read(max_upload + 1)
            total += len(data)
            if total > max_upload:
                raise ApiError(413, f"The folder is larger than {settings.max_upload_mb} MB.", "too_large")
            entries.append((path, data))
        filename, data, built_with = await run_in_threadpool(
            package_folder, entries, use_helm=settings.use_helm
        )
        return Response(
            data,
            media_type="application/gzip",
            headers={
                "Content-Disposition": _attachment(filename),
                "X-Chart-Filename": filename,
                "X-Built-With": built_with,
            },
        )

    # ------------------------------------------------------------------ web UI

    if settings.static_dir and settings.static_dir.is_dir():
        app.mount("/", StaticFiles(directory=settings.static_dir, html=True), name="ui")
    else:

        @app.get("/", include_in_schema=False)
        def no_ui() -> JSONResponse:
            return JSONResponse(
                {"error": "The web UI is not built. Run 'npm run build' in frontend/, "
                 "or set CMWEB_STATIC_DIR."},
                status_code=404,
            )

    return app
