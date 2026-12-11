from __future__ import annotations

import base64
import io
import tarfile

from conftest import CSRF
from fake_chartmuseum import chart_tgz


def test_config_reports_settings(make_api):
    api = make_api(default_url="http://cm:8080", default_name="PCAI", read_only=True)
    body = api.get("/api/config").json()
    assert body["readOnly"] is True
    assert body["defaultEndpoint"] == {
        "name": "PCAI", "url": "http://cm:8080", "repo": "", "hasCredentials": False,
    }


def test_info(api):
    body = api.get("/api/cm/info").json()
    assert body["healthy"] is True
    assert body["serverVersion"] == "v0.16.2-fake"
    assert (body["charts"], body["versions"]) == (2, 3)


def test_list_and_get(api):
    charts = api.get("/api/cm/charts").json()["charts"]
    assert list(charts) == ["demo", "other"]
    assert [v["version"] for v in charts["demo"]] == ["0.2.0", "0.1.0"]
    versions = api.get("/api/cm/charts/demo").json()["versions"]
    assert versions[0]["appVersion"] == "1.1.0"
    assert api.get("/api/cm/charts/demo/0.1.0").json()["version"] == "0.1.0"


def test_missing_chart_is_404(api):
    resp = api.get("/api/cm/charts/nope")
    assert resp.status_code == 404
    assert resp.json()["code"] == "not_found"


def test_files_and_file_content(api, server):
    files = api.get("/api/cm/charts/demo/0.2.0/files").json()
    paths = [f["path"] for f in files["files"]]
    assert paths[:3] == ["Chart.yaml", "values.yaml", "README.md"]
    assert "templates/deployment.yaml" in paths
    assert files["filename"] == "demo-0.2.0.tgz"
    body = api.get("/api/cm/charts/demo/0.2.0/file", params={"path": "values.yaml"}).json()
    assert body["content"] == "replicaCount: 3\n"
    assert body["binary"] is False
    assert api.get("/api/cm/charts/demo/0.2.0/file", params={"path": "x"}).status_code == 404
    # The package is downloaded once and then served from the cache.
    downloads = [p for m, p in server.requests if p.endswith(".tgz")]
    assert len(downloads) == 1


def test_download(api, server):
    resp = api.get("/api/cm/charts/demo/0.1.0/download")
    assert resp.status_code == 200
    assert resp.content == server.charts["demo"]["0.1.0"][1]
    assert 'filename="demo-0.1.0.tgz"' in resp.headers["content-disposition"]


def test_prov_missing(api):
    resp = api.get("/api/cm/charts/demo/0.1.0/prov")
    assert resp.status_code == 404
    assert resp.json()["code"] == "no_provenance"


def test_compare(api):
    body = api.get("/api/cm/compare/demo", params={"from": "0.1.0", "to": "0.2.0"}).json()
    status = {f["path"]: f["status"] for f in body["files"]}
    assert status["values.yaml"] == "modified"
    assert status["Chart.yaml"] == "modified"
    assert status["templates/deployment.yaml"] == "unchanged"
    assert body["from"]["version"] == "0.1.0" and body["to"]["version"] == "0.2.0"


def test_inspect_and_upload(api, server):
    package = chart_tgz("fresh", "2.0.0")
    files = {"chart": ("fresh-2.0.0.tgz", package, "application/gzip")}
    info = api.post("/api/cm/inspect", files=files).json()
    assert info["metadata"]["name"] == "fresh"
    assert info["exists"] is False
    assert info["values"]["content"].startswith("replicaCount")

    resp = api.post("/api/cm/charts", files=files)
    assert resp.status_code == 201, resp.text
    assert server.has("fresh", "2.0.0")

    assert api.post("/api/cm/inspect", files=files).json()["exists"] is True
    conflict = api.post("/api/cm/charts", files=files)
    assert conflict.status_code == 409
    assert conflict.json()["code"] == "exists"
    forced = api.post("/api/cm/charts", files=files, data={"force": "true"})
    assert forced.status_code == 201


def test_upload_with_provenance(api, server):
    files = {
        "chart": ("p-1.0.0.tgz", chart_tgz("p", "1.0.0"), "application/gzip"),
        "prov": ("p-1.0.0.tgz.prov", b"-----BEGIN PGP SIGNED MESSAGE-----", "application/octet-stream"),
    }
    assert api.post("/api/cm/charts", files=files).status_code == 201
    assert server.provenance["p-1.0.0"].startswith(b"-----BEGIN")


def test_upload_rejects_non_chart(api):
    files = {"chart": ("x.tgz", b"not a tarball", "application/gzip")}
    resp = api.post("/api/cm/charts", files=files)
    assert resp.status_code == 400
    assert resp.json()["code"] == "invalid_chart"


def test_delete(api, server):
    assert api.delete("/api/cm/charts/demo/0.1.0").json()["deleted"] is True
    assert not server.has("demo", "0.1.0")
    assert api.delete("/api/cm/charts/demo/0.1.0").status_code == 404


def test_writes_need_csrf_header(make_api, server):
    api = make_api()
    resp = api.delete("/api/cm/charts/demo/0.1.0", headers={"X-CM-URL": server.url})
    assert resp.status_code == 403
    assert resp.json()["code"] == "csrf"
    assert server.has("demo", "0.1.0")


def test_read_only(make_api, server):
    api = make_api(read_only=True)
    headers = {"X-CM-URL": server.url, **CSRF}
    assert api.delete("/api/cm/charts/demo/0.1.0", headers=headers).status_code == 403
    files = {"chart": ("f.tgz", chart_tgz("f", "1.0.0"), "application/gzip")}
    assert api.post("/api/cm/charts", files=files, headers=headers).status_code == 403
    assert api.get("/api/cm/charts", headers=headers).status_code == 200


def test_auth_header_is_forwarded(make_api, auth_server):
    api = make_api()
    headers = {"X-CM-URL": auth_server.url}
    denied = api.get("/api/cm/charts", headers=headers)
    assert denied.status_code == 401
    assert denied.json()["code"] == "auth"
    assert "requires a sign-in" in denied.json()["error"]
    wrong = base64.b64encode(b"admin:nope").decode()
    rejected = api.get("/api/cm/charts", headers={**headers, "X-CM-Auth": f"Basic {wrong}"})
    assert "rejected the credentials" in rejected.json()["error"]
    token = base64.b64encode(b"admin:s3cret").decode()
    ok = api.get("/api/cm/charts", headers={**headers, "X-CM-Auth": f"Basic {token}"})
    assert list(ok.json()["charts"]) == ["secure"]


def test_default_endpoint_uses_server_credentials(make_api, auth_server):
    api = make_api(default_url=auth_server.url, default_username="admin", default_password="s3cret")
    assert list(api.get("/api/cm/charts").json()["charts"]) == ["secure"]
    # The same credentials are not lent to other endpoints.
    other = api.get("/api/cm/charts", headers={"X-CM-URL": "http://127.0.0.1:1"})
    assert other.json()["code"] == "unreachable"


def test_no_endpoint(make_api):
    resp = make_api().get("/api/cm/charts")
    assert resp.status_code == 400
    assert resp.json()["code"] == "no_endpoint"


def test_allowed_hosts(make_api, server):
    api = make_api(allowed_hosts=["*.svc.cluster.local"])
    resp = api.get("/api/cm/charts", headers={"X-CM-URL": server.url})
    assert resp.status_code == 403
    assert resp.json()["code"] == "forbidden_url"
    api = make_api(allowed_hosts=["127.0.0.1"])
    assert api.get("/api/cm/charts", headers={"X-CM-URL": server.url}).status_code == 200


def test_custom_urls_disabled(make_api, server):
    api = make_api(default_url=server.url, allow_custom_urls=False)
    assert api.get("/api/cm/charts").status_code == 200
    resp = api.get("/api/cm/charts", headers={"X-CM-URL": "http://elsewhere:8080"})
    assert resp.status_code == 403


def test_unreachable_in_cluster_hint(make_api):
    api = make_api(timeout=2)
    resp = api.get(
        "/api/cm/charts", headers={"X-CM-URL": "http://chartmuseum.nowhere-ns.svc.cluster.local:8080"}
    )
    assert resp.status_code == 502
    assert "inside the same Kubernetes cluster" in resp.json()["error"]


def test_package_folder(make_api):
    api = make_api(use_helm=False)
    files = [
        ("files", ("Chart.yaml", b"apiVersion: v2\nname: web\nversion: 0.3.0\n")),
        ("files", ("values.yaml", b"a: 1\n")),
        ("files", ("service.yaml", b"kind: Service\n")),
        ("files", ("x.bak", b"skip\n")),
        ("files", (".helmignore", b"*.bak\n")),
    ]
    paths = ["web/Chart.yaml", "web/values.yaml", "web/templates/service.yaml", "web/x.bak", "web/.helmignore"]
    resp = api.post("/api/package", files=files, data={"paths": paths}, headers=CSRF)
    assert resp.status_code == 200, resp.text
    assert resp.headers["x-chart-filename"] == "web-0.3.0.tgz"
    assert resp.headers["x-built-with"] == "python"
    with tarfile.open(fileobj=io.BytesIO(resp.content), mode="r:gz") as tar:
        names = sorted(tar.getnames())
    assert "web/templates/service.yaml" in names
    assert "web/x.bak" not in names


def test_package_folder_rejects_traversal(make_api):
    api = make_api(use_helm=False)
    files = [("files", ("Chart.yaml", b"apiVersion: v2\nname: x\nversion: 1.0.0\n"))]
    resp = api.post("/api/package", files=files, data={"paths": ["../../etc/Chart.yaml"]}, headers=CSRF)
    assert resp.status_code == 400


def test_package_folder_without_chart(make_api):
    api = make_api(use_helm=False)
    files = [("files", ("a.txt", b"hi"))]
    resp = api.post("/api/package", files=files, data={"paths": ["dir/a.txt"]}, headers=CSRF)
    assert resp.status_code == 400
    assert "no Chart.yaml" in resp.json()["error"]


def test_repo_client_paths():
    from chartmuseumweb.connection import RepoClient

    client = RepoClient("http://cm:8080/ctx", repo="org1/repoa")
    assert client.url_for("api/charts") == "http://cm:8080/ctx/api/org1/repoa/charts"
    assert client.url_for("api/charts/a/1.0") == "http://cm:8080/ctx/api/org1/repoa/charts/a/1.0"
    assert client.url_for("charts/a-1.0.tgz") == "http://cm:8080/ctx/org1/repoa/charts/a-1.0.tgz"
    assert client.url_for("index.yaml") == "http://cm:8080/ctx/org1/repoa/index.yaml"
    assert client.url_for("health") == "http://cm:8080/ctx/health"
    assert client.repo_url == "http://cm:8080/ctx/org1/repoa"


def test_bad_repo_path(api):
    resp = api.get("/api/cm/charts", headers={"X-CM-Repo": "../x"})
    assert resp.status_code == 400


def test_security_headers(api):
    resp = api.get("/api/config")
    assert "default-src 'self'" in resp.headers["content-security-policy"]
    assert resp.headers["x-content-type-options"] == "nosniff"


def test_index_yaml(api):
    body = api.get("/api/cm/index").json()
    assert body["url"].endswith("/index.yaml")
    assert "inference" not in body["content"] and "demo:" in body["content"]
