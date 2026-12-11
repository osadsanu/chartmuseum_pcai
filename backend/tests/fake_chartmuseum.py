"""In-process fake of the ChartMuseum HTTP API, for tests.

Copied from the chartmuseumcli test suite, with GET /info and GET /index.yaml added.

Mimics the endpoints and response shapes of ChartMuseum v0.16 (local storage, depth 0).
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import tarfile
import threading
from datetime import datetime, timezone
from email import message_from_bytes
from email.policy import HTTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, unquote, urlsplit

import yaml


def chart_tgz(
    name: str = "demo",
    version: str = "0.1.0",
    app_version: str = "1.0.0",
    description: str = "A demo chart",
    values: str = "replicaCount: 1\nimage:\n  repository: nginx\n  tag: stable\n",
) -> bytes:
    """Build a minimal packaged chart in memory, laid out like 'helm package' output."""
    files = {
        "Chart.yaml": (
            f"apiVersion: v2\nname: {name}\nversion: {version}\n"
            f'appVersion: "{app_version}"\ndescription: {description}\ntype: application\n'
        ),
        "values.yaml": values,
        "templates/deployment.yaml": (
            "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: {{ .Release.Name }}\n"
        ),
        "README.md": f"# {name}\n\nThe {name} chart.\n",
    }
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
        for path, content in files.items():
            raw = content.encode()
            info = tarfile.TarInfo(f"{name}/{path}")
            info.size = len(raw)
            tar.addfile(info, io.BytesIO(raw))
    return buffer.getvalue()


def _chart_yaml(data: bytes) -> Dict[str, Any]:
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for member in tar.getmembers():
            parts = member.name.split("/")
            if len(parts) == 2 and parts[1] == "Chart.yaml":
                return yaml.safe_load(tar.extractfile(member).read())
    raise ValueError("no Chart.yaml")


class FakeChartMuseum:
    def __init__(self, username: Optional[str] = None, password: Optional[str] = None) -> None:
        self.username = username
        self.password = password
        # name -> version -> (metadata, package bytes)
        self.charts: Dict[str, Dict[str, Tuple[Dict[str, Any], bytes]]] = {}
        self.provenance: Dict[str, bytes] = {}
        self.requests: List[Tuple[str, str]] = []
        self._server: Optional[ThreadingHTTPServer] = None

    # ------------------------------------------------------------------ state

    def add(self, data: bytes) -> Dict[str, Any]:
        meta = _chart_yaml(data)
        name, version = str(meta["name"]), str(meta["version"])
        meta.update(
            {
                "name": name,
                "version": version,
                "urls": [f"charts/{name}-{version}.tgz"],
                "created": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                "digest": hashlib.sha256(data).hexdigest(),
            }
        )
        self.charts.setdefault(name, {})[version] = (meta, data)
        return meta

    def has(self, name: str, version: str) -> bool:
        return version in self.charts.get(name, {})

    def versions(self, name: str) -> List[Dict[str, Any]]:
        return [meta for meta, _ in reversed(list(self.charts.get(name, {}).values()))]

    # ------------------------------------------------------------------ server

    @property
    def url(self) -> str:
        assert self._server is not None
        host, port = self._server.server_address[:2]
        return f"http://{host}:{port}"

    def start(self) -> "FakeChartMuseum":
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), _make_handler(self))
        threading.Thread(
            target=self._server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
        ).start()
        return self

    def stop(self) -> None:
        if self._server:
            self._server.shutdown()
            self._server.server_close()


def _make_handler(fake: FakeChartMuseum):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args: Any) -> None:  # keep test output quiet
            pass

        # ---------------------------------------------------------- helpers

        def _send(self, status: int, body: Any = None, raw: Optional[bytes] = None,
                  content_type: str = "application/json; charset=utf-8") -> None:
            payload = raw if raw is not None else json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(payload)))
            if status == 401:
                self.send_header("WWW-Authenticate", 'Basic realm="ChartMuseum"')
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(payload)

        def _authorized(self) -> bool:
            if not fake.username:
                return True
            expected = base64.b64encode(f"{fake.username}:{fake.password}".encode()).decode()
            return self.headers.get("Authorization") == f"Basic {expected}"

        def _route(self) -> Tuple[List[str], Dict[str, List[str]]]:
            parts = urlsplit(self.path)
            segments = [unquote(s) for s in parts.path.strip("/").split("/") if s]
            return segments, parse_qs(parts.query, keep_blank_values=True)

        def _body(self) -> bytes:
            return self.rfile.read(int(self.headers.get("Content-Length") or 0))

        def _dispatch(self) -> None:
            segments, query = self._route()
            fake.requests.append((self.command, self.path))
            if segments == ["health"]:
                return self._send(200, {"healthy": True})
            if segments == ["info"]:
                return self._send(200, {"version": "v0.16.2-fake"})
            if not self._authorized():
                return self._send(401, {"error": "unauthorized"})
            handler = getattr(self, f"_{self.command.lower()}", None)
            if handler is None:
                return self._send(405, {"error": "method not allowed"})
            return handler(segments, query)

        do_GET = do_HEAD = do_POST = do_DELETE = _dispatch

        # ---------------------------------------------------------- routes

        def _get(self, seg: List[str], query: Dict[str, List[str]]) -> None:
            if seg == ["api", "charts"]:
                return self._send(200, {name: fake.versions(name) for name in fake.charts})
            if len(seg) == 3 and seg[:2] == ["api", "charts"]:
                if seg[2] not in fake.charts:
                    return self._send(404, {"error": "chart not found"})
                return self._send(200, fake.versions(seg[2]))
            if len(seg) == 4 and seg[:2] == ["api", "charts"]:
                if not fake.has(seg[2], seg[3]):
                    return self._send(404, {"error": "improper constraint: " + seg[3]})
                return self._send(200, fake.charts[seg[2]][seg[3]][0])
            if len(seg) == 2 and seg[0] == "charts":
                for name, versions in fake.charts.items():
                    for version, (_, data) in versions.items():
                        if seg[1] == f"{name}-{version}.tgz":
                            return self._send(200, raw=data, content_type="application/x-tar")
                return self._send(404, {"error": "not found"})
            if seg == ["index.yaml"]:
                index = {
                    "apiVersion": "v1",
                    "entries": {name: fake.versions(name) for name in sorted(fake.charts)},
                    "generated": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                }
                return self._send(200, raw=yaml.safe_dump(index, sort_keys=False).encode(),
                                  content_type="application/x-yaml")
            if seg == []:
                return self._send(200, raw=b"<html>Welcome to ChartMuseum!</html>",
                                  content_type="text/html")
            return self._send(404, {"error": "not found"})

        _head = _get

        def _delete(self, seg: List[str], query: Dict[str, List[str]]) -> None:
            if len(seg) == 4 and seg[:2] == ["api", "charts"]:
                name, version = seg[2], seg[3]
                if not fake.has(name, version):
                    return self._send(404, {"error": f"remove {name}-{version}.tgz: no such file or directory"})
                del fake.charts[name][version]
                if not fake.charts[name]:
                    del fake.charts[name]
                return self._send(200, {"deleted": True})
            return self._send(404, {"error": "not found"})

        def _post(self, seg: List[str], query: Dict[str, List[str]]) -> None:
            if seg != ["api", "charts"]:
                return self._send(404, {"error": "not found"})
            body = self._body()
            prov = None
            content_type = self.headers.get("Content-Type", "")
            if content_type.startswith("multipart/form-data"):
                message = message_from_bytes(
                    f"Content-Type: {content_type}\r\n\r\n".encode() + body, policy=HTTP
                )
                parts = {p.get_param("name", header="content-disposition"): p.get_payload(decode=True)
                         for p in message.iter_parts()}
                body, prov = parts.get("chart", b""), parts.get("prov")
            try:
                meta = _chart_yaml(body)
            except Exception:
                return self._send(500, {"error": "gzip: invalid header"})
            if fake.has(str(meta["name"]), str(meta["version"])) and "force" not in query:
                return self._send(409, {"error": "file already exists"})
            meta = fake.add(body)
            if prov is not None:
                fake.provenance[f"{meta['name']}-{meta['version']}"] = prov
            return self._send(201, {"saved": True})

    return Handler
