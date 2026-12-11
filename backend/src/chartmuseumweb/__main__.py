"""Run the server: ``python -m chartmuseumweb`` or ``chartmuseum-web``."""

from __future__ import annotations

import logging
import os


def main() -> None:
    import uvicorn

    logging.basicConfig(level=os.environ.get("CMWEB_LOG_LEVEL", "INFO").upper())
    uvicorn.run(
        "chartmuseumweb.app:create_app",
        factory=True,
        host=os.environ.get("CMWEB_HOST", "127.0.0.1"),
        port=int(os.environ.get("CMWEB_PORT", "8080")),
        proxy_headers=True,
        forwarded_allow_ips="*",
        log_level=os.environ.get("CMWEB_LOG_LEVEL", "info").lower(),
    )


if __name__ == "__main__":
    main()
