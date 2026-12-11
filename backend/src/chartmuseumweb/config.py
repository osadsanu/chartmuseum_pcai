"""Server settings, read from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Mapping, Optional

_TRUE = {"1", "true", "yes", "on"}


def _bool(env: Mapping[str, str], name: str, default: bool) -> bool:
    value = env.get(name)
    return default if value is None or value.strip() == "" else value.strip().lower() in _TRUE


def _int(env: Mapping[str, str], name: str, default: int) -> int:
    try:
        return int(env.get(name, "") or default)
    except ValueError:
        return default


def _float(env: Mapping[str, str], name: str, default: float) -> float:
    try:
        return float(env.get(name, "") or default)
    except ValueError:
        return default


def _list(env: Mapping[str, str], name: str, default: List[str]) -> List[str]:
    value = env.get(name)
    if value is None or not value.strip():
        return list(default)
    return [item.strip() for item in value.split(",") if item.strip()]


def _default_static_dir() -> Optional[Path]:
    packaged = Path(__file__).parent / "static"
    if (packaged / "index.html").is_file():
        return packaged
    # Running from a source checkout after `npm run build` in frontend/.
    checkout = Path(__file__).resolve().parents[3] / "frontend" / "dist"
    if (checkout / "index.html").is_file():
        return checkout
    return None


@dataclass(frozen=True)
class Settings:
    # Endpoint offered to every user ("server default"). Its credentials never reach the browser.
    default_url: Optional[str] = None
    default_name: str = "ChartMuseum"
    default_repo: str = ""
    default_username: Optional[str] = None
    default_password: Optional[str] = None
    default_token: Optional[str] = None
    default_insecure: bool = False

    # Which endpoints users may add themselves.
    allow_custom_urls: bool = True
    allowed_hosts: List[str] = field(default_factory=lambda: ["*"])

    read_only: bool = False
    ca_bundle: Optional[str] = None
    timeout: float = 30.0
    max_upload_mb: int = 50
    cache_mb: int = 128
    use_helm: bool = True
    static_dir: Optional[Path] = None

    @classmethod
    def from_env(cls, env: Optional[Mapping[str, str]] = None) -> "Settings":
        env = os.environ if env is None else env
        static = env.get("CMWEB_STATIC_DIR")
        return cls(
            default_url=(env.get("CHARTMUSEUM_URL") or "").strip() or None,
            default_name=(env.get("CHARTMUSEUM_NAME") or "").strip() or "ChartMuseum",
            default_repo=(env.get("CHARTMUSEUM_REPO") or "").strip().strip("/"),
            default_username=env.get("CHARTMUSEUM_USERNAME") or None,
            default_password=env.get("CHARTMUSEUM_PASSWORD") or None,
            default_token=env.get("CHARTMUSEUM_TOKEN") or None,
            default_insecure=_bool(env, "CHARTMUSEUM_INSECURE", False),
            allow_custom_urls=_bool(env, "CMWEB_ALLOW_CUSTOM_URLS", True),
            allowed_hosts=_list(env, "CMWEB_ALLOWED_HOSTS", ["*"]),
            read_only=_bool(env, "CMWEB_READ_ONLY", False),
            ca_bundle=env.get("CMWEB_CA_BUNDLE") or None,
            timeout=_float(env, "CMWEB_TIMEOUT", 30.0),
            max_upload_mb=_int(env, "CMWEB_MAX_UPLOAD_MB", 50),
            cache_mb=_int(env, "CMWEB_CACHE_MB", 128),
            use_helm=_bool(env, "CMWEB_USE_HELM", True),
            static_dir=Path(static) if static else _default_static_dir(),
        )
