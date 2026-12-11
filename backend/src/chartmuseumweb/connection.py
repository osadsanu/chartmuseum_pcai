"""Builds a ChartMuseum client for each request from the endpoint the browser selected.

The browser sends the endpoint in headers; the web server is stateless:

    X-CM-URL        ChartMuseum base URL. Omitted: the server's default endpoint.
    X-CM-Repo       Repository path for multitenant servers (``org1/repoa``). Optional.
    X-CM-Auth       ``Basic <base64 user:pass>`` or ``Bearer <token>``. Optional.
    X-CM-Insecure   ``true`` to skip TLS certificate verification.
"""

from __future__ import annotations

import base64
import binascii
import fnmatch
import posixpath
import re
from dataclasses import dataclass
from typing import Any, List, Mapping, Optional, Tuple, Union
from urllib.parse import unquote, urljoin, urlsplit

from chartmuseumcli.client import (
    ChartMuseumClient,
    ChartNotFoundError,
    ChartVersion,
    normalize_base_url,
)

from ._version import __version__
from .config import Settings
from .errors import ApiError

_REPO_RE = re.compile(r"^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$")


class RepoClient(ChartMuseumClient):
    """ChartMuseumClient that also understands multitenant repository paths.

    With ``repo="org1/repoa"`` the API lives at ``/api/org1/repoa/charts`` and packages at
    ``/org1/repoa/charts/<file>.tgz`` (ChartMuseum ``--depth``).
    """

    def __init__(self, url: str, *, repo: str = "", **kwargs: Any) -> None:
        super().__init__(url, **kwargs)
        self.repo = repo.strip("/")
        self.session.headers["User-Agent"] = f"chartmuseum-web/{__version__}"

    @property
    def repo_url(self) -> str:
        """URL to give to ``helm repo add``."""
        return f"{self.base_url}/{self.repo}" if self.repo else self.base_url

    def url_for(self, path: str) -> str:
        path = path.lstrip("/")
        if self.repo:
            if path == "api/charts" or path.startswith("api/charts/"):
                path = f"api/{self.repo}/{path[len('api/'):]}"
            elif path.startswith("charts/") or path == "index.yaml":
                path = f"{self.repo}/{path}"
        return super().url_for(path)

    def package_filename(self, name: str, version: str, meta: ChartVersion) -> str:
        urls = meta.get("urls") or []
        if urls:
            absolute = urljoin(self.repo_url + "/", str(urls[0]))
            found = unquote(posixpath.basename(urlsplit(absolute).path))
            if found and re.fullmatch(r"[A-Za-z0-9._+-]+", found) and not found.startswith("."):
                return found
        return f"{name}-{version}.tgz"

    def download_chart(
        self, name: str, version: str, meta: Optional[ChartVersion] = None
    ) -> Tuple[str, bytes]:
        if not self.repo:
            return super().download_chart(name, version, meta)
        if meta is None:
            meta = self.get_chart_version(name, version)
        filename = self.package_filename(name, version, meta)
        candidates: List[str] = []
        urls = meta.get("urls") or []
        if urls:
            absolute = urljoin(self.repo_url + "/", str(urls[0]))
            if urlsplit(absolute).netloc == urlsplit(self.base_url).netloc:
                candidates.append(absolute)
        fallback = self.url_for(f"charts/{filename}")
        if fallback not in candidates:
            candidates.append(fallback)
        for url in candidates:
            try:
                return filename, self._request("GET", url).content
            except ChartNotFoundError:
                continue
        raise ChartNotFoundError(
            f"package for chart '{name}' version '{version}' not found on the server", 404
        )


@dataclass(frozen=True)
class Target:
    url: str
    repo: str = ""
    username: Optional[str] = None
    password: Optional[str] = None
    token: Optional[str] = None
    insecure: bool = False
    is_default: bool = False


def _host_allowed(url: str, patterns: List[str]) -> bool:
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    candidates = {host, parts.netloc.lower().rsplit("@", 1)[-1]}
    return any(
        fnmatch.fnmatchcase(candidate, pattern.lower())
        for pattern in patterns
        for candidate in candidates
    )


def _parse_auth(value: str) -> Tuple[Optional[str], Optional[str], Optional[str]]:
    scheme, _, credentials = value.strip().partition(" ")
    credentials = credentials.strip()
    if scheme.lower() == "basic" and credentials:
        try:
            decoded = base64.b64decode(credentials, validate=True).decode("utf-8")
        except (binascii.Error, UnicodeDecodeError):
            raise ApiError(400, "The X-CM-Auth header is not valid base64.", "bad_request") from None
        username, _, password = decoded.partition(":")
        return (username or None), password, None
    if scheme.lower() == "bearer" and credentials:
        return None, None, credentials
    raise ApiError(400, "X-CM-Auth must be 'Basic <base64>' or 'Bearer <token>'.", "bad_request")


def _normalize(url: str) -> str:
    try:
        return normalize_base_url(url)
    except ValueError as exc:
        raise ApiError(400, str(exc)[:1].upper() + str(exc)[1:] + ".", "bad_url") from None


def _clean_repo(repo: str) -> str:
    repo = (repo or "").strip().strip("/")
    if repo and (not _REPO_RE.match(repo) or {".", ".."} & set(repo.split("/"))):
        raise ApiError(400, f"'{repo}' is not a valid repository path.", "bad_url")
    return repo


def resolve_target(headers: Mapping[str, str], settings: Settings) -> Target:
    raw_url = (headers.get("x-cm-url") or "").strip()
    repo = _clean_repo(headers.get("x-cm-repo") or "")
    auth = headers.get("x-cm-auth") or ""
    insecure = (headers.get("x-cm-insecure") or "").strip().lower() in {"1", "true", "yes"}

    default_url = _normalize(settings.default_url) if settings.default_url else None

    if not raw_url:
        if not default_url:
            raise ApiError(
                400, "No ChartMuseum endpoint selected. Add one on the Endpoints page.", "no_endpoint"
            )
        url, repo, is_default = default_url, settings.default_repo, True
    else:
        url = _normalize(raw_url)
        is_default = url == default_url and repo == settings.default_repo
        if not is_default:
            if not settings.allow_custom_urls:
                raise ApiError(
                    403, "This server only allows its configured ChartMuseum endpoint.", "forbidden_url"
                )
            if not _host_allowed(url, settings.allowed_hosts):
                raise ApiError(
                    403,
                    f"{urlsplit(url).netloc} is not in this server's list of allowed hosts "
                    "(CMWEB_ALLOWED_HOSTS).",
                    "forbidden_url",
                )

    username = password = token = None
    if auth:
        username, password, token = _parse_auth(auth)
    elif is_default:
        username, password, token = (
            settings.default_username,
            settings.default_password,
            settings.default_token,
        )
    if is_default and not raw_url:
        insecure = settings.default_insecure

    return Target(
        url=url,
        repo=repo,
        username=username,
        password=password,
        token=token,
        insecure=insecure,
        is_default=is_default,
    )


def make_client(target: Target, settings: Settings) -> RepoClient:
    verify: Union[bool, str] = True
    if target.insecure:
        verify = False
    elif settings.ca_bundle:
        verify = settings.ca_bundle
    return RepoClient(
        target.url,
        repo=target.repo,
        username=target.username,
        password=target.password,
        token=target.token,
        verify=verify,
        timeout=settings.timeout,
    )
