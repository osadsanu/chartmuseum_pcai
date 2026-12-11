# ChartMuseum web

A web interface for [ChartMuseum](https://github.com/helm/chartmuseum) Helm chart repositories,
built to run inside HPE Private Cloud AI (PCAI). It is the browser companion of
[chartmuseumcli](../chartMuseumCLI) and uses the same ChartMuseum client and chart packager.

- **Endpoints.** Users add the URL of any ChartMuseum, optionally with basic auth or a bearer token.
  They are saved in the browser, and users switch between them from the top bar. The server can
  also provide a default endpoint whose credentials never reach the browser.
- **Charts.** Every chart with its latest version, app version, number of versions and last
  update, with search and sorting.
- **Versions.** A release timeline per chart. Each version shows its README, `values.yaml`, every
  file in the package, and `Chart.yaml` with dependencies and maintainers.
- **Compare.** Pick any two versions to see what changed in `Chart.yaml` (including dependency
  versions), which files were added, removed or changed, and a line diff of each file, unified or
  side by side.
- **Upload.** Drop `.tgz` packages, whole chart folders (packaged on the server, `.helmignore`
  respected) and `.prov` signatures. Each package is checked before upload. Replacing an existing
  version needs an explicit tick.
- **Download.** Packages, provenance files, or any single file of a package.
- **Delete.** One version, several, or a whole chart, always after confirmation.
- **Repository.** Server health and version, `helm repo add` commands, the raw `index.yaml`.

## How it works

```
browser ──► chartmuseum-web (FastAPI, this repo) ──► ChartMuseum REST API
            serves the UI and /api/*                 /api/charts, /charts/*.tgz, ...
```

The browser never talks to ChartMuseum directly. The Python server forwards each request to the
endpoint named in the request's `X-CM-*` headers. This is needed because:

- in-cluster addresses such as `chartmuseum.ez-chartmuseum-ns.svc.cluster.local` only resolve
  inside the cluster;
- calling ChartMuseum from the browser would need it to allow cross-origin requests, including
  preflight requests for uploads and deletes;
- TLS options (custom CA, skip verification) and the default endpoint's credentials belong on
  the server.

The server keeps no state. Downloaded packages are cached in memory, keyed by their digest, so
browsing files and comparing versions downloads each package once.

## Run it locally

Requires Python 3.10+ and Node 20+.

```bash
make setup      # Python venv in backend/.venv, npm packages in frontend/
make fake       # terminal 1: fake ChartMuseum with sample charts on :8090
make api        # terminal 2: server on :8080, default endpoint = the fake
make ui         # terminal 3: UI with hot reload on http://localhost:5173
```

To use a real ChartMuseum, build the UI once and point the server at it:

```bash
make build
CHARTMUSEUM_URL=http://localhost:8081 backend/.venv/bin/chartmuseum-web   # http://localhost:8080
```

An in-cluster ChartMuseum can be reached from a workstation with a port-forward:

```bash
kubectl -n ez-chartmuseum-ns port-forward svc/chartmuseum 8081:8080
```

## Deploy to HPE Private Cloud AI

The Helm chart in [deploy/chartmuseum-web](deploy/chartmuseum-web) is ready for PCAI's
**Import Framework**. It includes the `ezua` values section, an Istio VirtualService on the
platform gateway, and an AuthorizationPolicy that puts the site behind the platform's single
sign-on.

1. Build the image and push it to a registry the cluster can pull from:

   ```bash
   make image IMAGE=registry.example.com/tools/chartmuseum-web VERSION=0.1.0
   docker push registry.example.com/tools/chartmuseum-web:0.1.0
   ```

2. Package the chart: `make chart` writes `dist/chartmuseum-web-0.1.0.tgz`.

3. In PCAI, open **Tools & Frameworks**, then **Import Framework**. Give it a name and icon,
   upload the `.tgz`, choose a namespace and release name, and override values as needed:

   ```yaml
   image:
     repository: registry.example.com/tools/chartmuseum-web
     tag: "0.1.0"
   chartmuseum:
     url: http://chartmuseum.ez-chartmuseum-ns.svc.cluster.local:8080
   ```

4. Open the framework's tile. The site is served at `ezua.virtualService.endpoint`, which is
   `chartmuseum-web.<your PCAI domain>` by default.

Outside PCAI, install the chart with `--set ezua.enabled=false` and either
`ingress.enabled=true` or a port-forward.

### Chart values

| Value | Default | Description |
| --- | --- | --- |
| `chartmuseum.url` | PCAI's in-cluster ChartMuseum | Endpoint every user sees first |
| `chartmuseum.name` | `PCAI ChartMuseum` | Its display name |
| `chartmuseum.existingSecret` | | Secret with `username`, `password` and/or `token` keys |
| `chartmuseum.username`, `password`, `token` | | Or credentials stored in a Secret the chart creates |
| `chartmuseum.repo` | | Repository path on multitenant servers (`--depth`) |
| `web.readOnly` | `false` | Hide upload and delete |
| `web.allowCustomUrls` | `true` | Let users add other endpoints |
| `web.allowedHosts` | `*` | Host patterns users may add, comma-separated |
| `web.maxUploadMb` | `50` | Largest upload accepted |
| `web.caConfigMap` | | ConfigMap with a `ca.crt` key, to trust a private CA |
| `ezua.enabled` | `true` | Create the PCAI VirtualService |
| `ezua.virtualService.endpoint` | `chartmuseum-web.${DOMAIN_NAME}` | Host name on the platform gateway |
| `ezua.authorizationPolicy.enabled` | `true` | Require platform sign-on |
| `ingress.enabled` | `false` | Plain Kubernetes Ingress instead |

## Server configuration

The server reads environment variables. The Helm chart sets them from the values above.

| Variable | Default | Description |
| --- | --- | --- |
| `CHARTMUSEUM_URL` | | Default endpoint. Without it, users must add one |
| `CHARTMUSEUM_NAME` | `ChartMuseum` | Default endpoint's display name |
| `CHARTMUSEUM_REPO` | | Default endpoint's multitenant repository path |
| `CHARTMUSEUM_USERNAME`, `CHARTMUSEUM_PASSWORD` | | Basic auth for the default endpoint |
| `CHARTMUSEUM_TOKEN` | | Bearer token for the default endpoint |
| `CHARTMUSEUM_INSECURE` | `false` | Skip TLS verification for the default endpoint |
| `CMWEB_ALLOW_CUSTOM_URLS` | `true` | Allow endpoints other than the default |
| `CMWEB_ALLOWED_HOSTS` | `*` | `fnmatch` patterns for those endpoints' hosts |
| `CMWEB_READ_ONLY` | `false` | Refuse uploads and deletes |
| `CMWEB_CA_BUNDLE` | | CA bundle file for https endpoints |
| `CMWEB_MAX_UPLOAD_MB` | `50` | Upload size limit |
| `CMWEB_CACHE_MB` | `128` | Memory for cached packages |
| `CMWEB_TIMEOUT` | `30` | Seconds to wait for ChartMuseum |
| `CMWEB_USE_HELM` | `true` | Package folders with `helm package` when Helm is installed |
| `CMWEB_HOST`, `CMWEB_PORT` | `127.0.0.1`, `8080` | Listen address (the image uses `0.0.0.0`) |
| `CMWEB_STATIC_DIR` | `frontend/dist` | Built UI to serve |

## Security

- The site has no login of its own. In PCAI, keep `ezua.authorizationPolicy.enabled` on.
  Elsewhere, put it behind your SSO, or set `web.readOnly=true`.
- Anyone who can open the site can make the server send requests to any host matched by
  `CMWEB_ALLOWED_HOSTS`. Narrow it, for example to `*.svc.cluster.local`, or set
  `CMWEB_ALLOW_CUSTOM_URLS=false` to allow only the default endpoint.
- The default endpoint's credentials are only used for requests to that endpoint, and are never
  sent to the browser.
- Credentials users enter are kept in the browser's session storage, or in local storage if
  they tick "Remember". They are sent to the server with each request.
- Writes require an `X-Requested-With: chartmuseum-web` header, so other sites cannot trigger
  them. Pages are served with a strict Content-Security-Policy, and README files are sanitized.
- The UI loads nothing from the internet (fonts are bundled), so it works in air-gapped
  clusters. Only the API docs at `/api/docs` use a CDN.

## Server API

Interactive documentation is at `/api/docs`. Routes under `/api/cm/` take the endpoint from
these headers: `X-CM-URL` (omit for the default endpoint), `X-CM-Repo`, `X-CM-Auth`
(`Basic …` or `Bearer …`) and `X-CM-Insecure`.

| Route | ChartMuseum route used |
| --- | --- |
| `GET /api/cm/info` | `GET /health`, `GET /info`, `GET /api/charts` |
| `GET /api/cm/charts`, `GET /api/cm/charts/{name}` | `GET /api/charts[/{name}]` |
| `GET /api/cm/charts/{name}/{version}` | `GET /api/charts/{name}/{version}` |
| `GET …/{version}/files`, `GET …/{version}/file?path=` | `GET /charts/{name}-{version}.tgz`, read in the server |
| `GET …/{version}/download`, `GET …/{version}/prov` | `GET /charts/{file}.tgz[.prov]` |
| `GET /api/cm/compare/{name}?from=&to=` | both packages |
| `GET /api/cm/index` | `GET /index.yaml` |
| `POST /api/cm/inspect` | `GET /api/charts/{name}/{version}` (does it exist?) |
| `POST /api/cm/charts` | `POST /api/charts[?force]`, multipart with `prov` when signed |
| `DELETE /api/cm/charts/{name}/{version}` | `DELETE /api/charts/{name}/{version}` |
| `POST /api/package` | none: packages an uploaded chart folder |

## Development

```
backend/    FastAPI server (src/chartmuseumweb), tests, fake ChartMuseum
  vendor/   wheel of chartmuseumcli, the shared ChartMuseum client
frontend/   React + TypeScript UI (Vite)
deploy/     Helm chart
```

`make test` runs the backend tests against an in-process fake ChartMuseum, and type-checks the
UI. After changing the CLI's client, rebuild its wheel and copy it into `backend/vendor/`.
