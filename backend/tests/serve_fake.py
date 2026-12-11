"""Run the fake ChartMuseum with sample charts, to try the web UI without a cluster.

    python tests/serve_fake.py --port 8090
    CHARTMUSEUM_URL=http://127.0.0.1:8090 chartmuseum-web

Pass --username/--password to require basic auth.
"""

from __future__ import annotations

import argparse
import io
import sys
import tarfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional

sys.path.insert(0, str(Path(__file__).parent))

from fake_chartmuseum import FakeChartMuseum  # noqa: E402

ICON = (
    "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMiAz"
    "MiI+PHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iNiIgZmlsbD0iIzFkNzY1MCIvPjxwYXRoIGQ9Ik04IDIyIDE2IDEwIDI0"
    "IDIyeiIgZmlsbD0iI2ZmZiIvPjwvc3ZnPg=="
)


def package(name: str, version: str, files: Dict[str, str]) -> bytes:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
        for path, content in files.items():
            raw = content.encode()
            info = tarfile.TarInfo(f"{name}/{path}")
            info.size = len(raw)
            info.mtime = int(time.time())
            tar.addfile(info, io.BytesIO(raw))
    return buffer.getvalue()


def chart_yaml(name: str, version: str, app: str, description: str, extra: str = "") -> str:
    return (
        f"apiVersion: v2\nname: {name}\nversion: {version}\nappVersion: \"{app}\"\n"
        f"description: {description}\ntype: application\n{extra}"
    )


def gateway(version: str, app: str, replicas: int, gpu: bool, autoscaling: bool, rc: bool = False) -> Dict[str, str]:
    values = [
        "# Default values for inference-gateway.",
        f"replicaCount: {replicas}",
        "",
        "image:",
        "  repository: registry.local/ai/inference-gateway",
        f"  tag: \"{app}\"",
        "  pullPolicy: IfNotPresent",
        "",
        "service:",
        "  type: ClusterIP",
        "  port: 8080",
        "",
        "resources:",
        "  requests:",
        "    cpu: 500m",
        f"    memory: {'2Gi' if gpu else '1Gi'}",
    ]
    if gpu:
        values += ["  limits:", "    nvidia.com/gpu: 1"]
    if autoscaling:
        values += ["", "autoscaling:", "  enabled: true", "  minReplicas: 2", "  maxReplicas: 8", "  targetCPUUtilizationPercentage: 70"]
    values += ["", "ezua:", "  virtualService:", "    endpoint: \"gateway.${DOMAIN_NAME}\"", "    istioGateway: \"istio-system/ezaf-gateway\""]
    files = {
        "Chart.yaml": chart_yaml(
            "inference-gateway",
            version,
            app,
            "OpenAI-compatible gateway in front of the model serving endpoints",
            f"icon: {ICON}\nkeywords:\n  - llm\n  - inference\n  - gateway\nhome: https://example.com/inference-gateway\n"
            "maintainers:\n  - name: Platform team\n    email: platform@example.com\n"
            + ("dependencies:\n  - name: redis\n    version: 19.6.1\n    repository: oci://registry-1.docker.io/bitnamicharts\n    condition: cache.enabled\n" if version >= "1.0.0" else ""),
        ),
        "values.yaml": "\n".join(values) + "\n",
        "README.md": (
            f"# inference-gateway {version}\n\nRoutes requests to model endpoints served in HPE Private Cloud AI.\n\n"
            "## Install\n\n```bash\nhelm install gw pcai/inference-gateway -f values.yaml\n```\n\n"
            "## Values\n\n| Key | Default | Description |\n| --- | --- | --- |\n"
            f"| replicaCount | {replicas} | Pods to run |\n| service.port | 8080 | Service port |\n"
        ),
        "templates/deployment.yaml": (
            "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: {{ include \"gw.fullname\" . }}\n"
            "spec:\n  replicas: {{ .Values.replicaCount }}\n  template:\n    spec:\n      containers:\n"
            "        - name: gateway\n          image: \"{{ .Values.image.repository }}:{{ .Values.image.tag }}\"\n"
            "          resources: {{- toYaml .Values.resources | nindent 12 }}\n"
        ),
        "templates/service.yaml": "apiVersion: v1\nkind: Service\nmetadata:\n  name: {{ include \"gw.fullname\" . }}\nspec:\n  type: {{ .Values.service.type }}\n",
        "templates/_helpers.tpl": "{{- define \"gw.fullname\" -}}\n{{ .Release.Name }}-gateway\n{{- end }}\n",
        "templates/virtualservice.yaml": (
            "apiVersion: networking.istio.io/v1beta1\nkind: VirtualService\nmetadata:\n  name: {{ include \"gw.fullname\" . }}\n"
            "spec:\n  gateways:\n    - {{ .Values.ezua.virtualService.istioGateway }}\n  hosts:\n    - {{ .Values.ezua.virtualService.endpoint }}\n"
        ),
        "templates/NOTES.txt": "The gateway is available at https://{{ .Values.ezua.virtualService.endpoint }}\n",
    }
    if autoscaling:
        files["templates/hpa.yaml"] = "apiVersion: autoscaling/v2\nkind: HorizontalPodAutoscaler\nmetadata:\n  name: {{ include \"gw.fullname\" . }}\n"
    if version >= "1.0.0":
        files["values.schema.json"] = '{\n  "$schema": "https://json-schema.org/draft-07/schema#",\n  "type": "object",\n  "properties": {\n    "replicaCount": {"type": "integer", "minimum": 1}\n  }\n}\n'
    return files


def simple(name: str, version: str, app: str, description: str, values: str, extra: str = "", readme: bool = True) -> Dict[str, str]:
    files = {
        "Chart.yaml": chart_yaml(name, version, app, description, extra),
        "values.yaml": values,
        "templates/deployment.yaml": f"apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: {name}\n",
    }
    if readme:
        files["README.md"] = f"# {name}\n\n{description}.\n"
    return files


def seed(fake: FakeChartMuseum) -> None:
    now = datetime.now(timezone.utc)
    releases: List[tuple] = [
        ("inference-gateway", "0.1.0", gateway("0.1.0", "0.9.0", 1, False, False), 300),
        ("inference-gateway", "0.2.0", gateway("0.2.0", "0.10.0", 1, False, False), 240),
        ("inference-gateway", "0.2.1", gateway("0.2.1", "0.10.1", 2, False, False), 230),
        ("inference-gateway", "0.3.0-rc.1", gateway("0.3.0-rc.1", "0.11.0-rc1", 2, True, False), 170),
        ("inference-gateway", "0.3.0", gateway("0.3.0", "0.11.0", 2, True, False), 160),
        ("inference-gateway", "1.0.0", gateway("1.0.0", "1.0.0", 2, True, True), 75),
        ("inference-gateway", "1.0.1", gateway("1.0.1", "1.0.2", 2, True, True), 61),
        ("inference-gateway", "1.1.0", gateway("1.1.0", "1.1.0", 3, True, True), 3),
        ("vector-store", "2.3.0", simple("vector-store", "2.3.0", "1.24.0", "Vector database for retrieval-augmented generation", "persistence:\n  size: 50Gi\n"), 120),
        ("vector-store", "2.4.0", simple("vector-store", "2.4.0", "1.25.1", "Vector database for retrieval-augmented generation", "persistence:\n  size: 100Gi\nmetrics:\n  enabled: true\n"), 20),
        ("notebook-env", "0.5.2", simple("notebook-env", "0.5.2", "4.2.5", "JupyterLab image with CUDA and common ML libraries", "gpu: false\n", readme=False), 45),
        ("model-registry", "0.8.0", simple("model-registry", "0.8.0", "0.8.0", "Legacy model registry, replaced by MLflow", "db:\n  host: postgres\n"), 400),
        ("model-registry", "0.9.0", simple("model-registry", "0.9.0", "0.9.0", "Legacy model registry, replaced by MLflow", "db:\n  host: postgres\n", "deprecated: true\n"), 200),
    ]
    for name, version, files, days_ago in releases:
        meta = fake.add(package(name, version, files))
        meta["created"] = (now - timedelta(days=days_ago, hours=days_ago % 7)).isoformat().replace("+00:00", "Z")


def main(argv: Optional[List[str]] = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=8090)
    parser.add_argument("--username")
    parser.add_argument("--password")
    parser.add_argument("--empty", action="store_true", help="start without sample charts")
    args = parser.parse_args(argv)

    fake = FakeChartMuseum(username=args.username, password=args.password)
    if not args.empty:
        seed(fake)
    import fake_chartmuseum
    from http.server import ThreadingHTTPServer

    fake._server = ThreadingHTTPServer(("127.0.0.1", args.port), fake_chartmuseum._make_handler(fake))
    print(f"Fake ChartMuseum on {fake.url} ({sum(len(v) for v in fake.charts.values())} versions)", flush=True)
    try:
        fake._server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
