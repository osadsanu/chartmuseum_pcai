"""Errors returned to the browser as ``{"error": message, "code": code}``."""

from __future__ import annotations

import re
from typing import Tuple
from urllib.parse import urlsplit

import requests
from chartmuseumcli.client import (
    AuthenticationError,
    ChartExistsError,
    ChartMuseumError,
    ChartNotFoundError,
)


class ApiError(Exception):
    def __init__(self, status: int, message: str, code: str = "error") -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code


_ERRNO_RE = re.compile(r"\[Errno -?\d+\]\s*([^'\")\]]+)")
_CLUSTER_SUFFIXES = (".svc", ".svc.cluster.local", ".cluster.local")


def _reason(exc: BaseException) -> str:
    match = _ERRNO_RE.search(str(exc))
    if match:
        return match.group(1).strip()
    text = str(exc)
    return text if len(text) <= 300 else text[:300] + "..."


def translate(
    exc: ChartMuseumError, base_url: str, has_credentials: bool = False
) -> Tuple[int, str, str]:
    """Map a client error to ``(http_status, code, message)`` worded for the web UI.

    The CLI's messages mention command-line flags, which mean nothing here.
    """
    cause = exc.__cause__
    if isinstance(cause, requests.exceptions.SSLError):
        return (
            502,
            "tls",
            f"The TLS certificate of {base_url} could not be verified ({_reason(cause)}). "
            "Turn on 'Skip TLS verification' for this endpoint, or give the web server "
            "a CA bundle with CMWEB_CA_BUNDLE.",
        )
    if isinstance(cause, requests.exceptions.Timeout):
        return 504, "timeout", f"{base_url} did not answer in time."
    if isinstance(cause, requests.exceptions.ConnectionError):
        message = f"Could not connect to {base_url}: {_reason(cause)}."
        host = urlsplit(base_url).hostname or ""
        if host.endswith(_CLUSTER_SUFFIXES):
            message += (
                " In-cluster addresses only resolve when this web server runs inside the same "
                "Kubernetes cluster as ChartMuseum."
            )
        return 502, "unreachable", message
    if isinstance(exc, AuthenticationError):
        status = exc.status_code or 401
        if not has_credentials:
            message = (
                f"ChartMuseum requires a sign-in (HTTP {status}). "
                "Add a username and password, or a token, to this endpoint."
            )
        elif status == 403:
            message = "ChartMuseum accepted the sign-in but does not allow this action (HTTP 403)."
        else:
            message = (
                f"ChartMuseum rejected the credentials (HTTP {status}). "
                "Check the username, password or token of this endpoint."
            )
        return status, "auth", message
    if isinstance(exc, ChartNotFoundError):
        return 404, "not_found", _capitalize(str(exc))
    if isinstance(exc, ChartExistsError):
        return 409, "exists", _capitalize(str(exc))
    status = exc.status_code if exc.status_code and 400 <= exc.status_code < 500 else 502
    return status, "upstream", _capitalize(str(exc))


def _capitalize(text: str) -> str:
    return text[:1].upper() + text[1:] if text else text
