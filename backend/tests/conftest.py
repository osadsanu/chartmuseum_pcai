from __future__ import annotations

import sys
from pathlib import Path
from typing import Callable

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parent))

from fake_chartmuseum import FakeChartMuseum, chart_tgz  # noqa: E402

from chartmuseumweb.app import create_app  # noqa: E402
from chartmuseumweb.config import Settings  # noqa: E402

CSRF = {"X-Requested-With": "chartmuseum-web"}


@pytest.fixture
def server():
    fake = FakeChartMuseum().start()
    fake.add(chart_tgz("demo", "0.1.0", app_version="1.0.0"))
    fake.add(chart_tgz("demo", "0.2.0", app_version="1.1.0", values="replicaCount: 3\n"))
    fake.add(chart_tgz("other", "1.0.0", description="Another chart"))
    yield fake
    fake.stop()


@pytest.fixture
def auth_server():
    fake = FakeChartMuseum(username="admin", password="s3cret").start()
    fake.add(chart_tgz("secure", "1.0.0"))
    yield fake
    fake.stop()


@pytest.fixture
def make_api(tmp_path: Path) -> Callable[..., TestClient]:
    def factory(**overrides) -> TestClient:
        overrides.setdefault("static_dir", None)
        return TestClient(create_app(Settings(**overrides)))

    return factory


@pytest.fixture
def api(make_api, server) -> TestClient:
    """Web API whose browser-side endpoint points at the fake server."""
    client = make_api()
    client.headers.update({"X-CM-URL": server.url, **CSRF})
    return client
