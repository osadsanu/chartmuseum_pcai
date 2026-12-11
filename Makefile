# Common tasks. Run `make help` for the list.

PY      := backend/.venv/bin/python
IMAGE   ?= chartmuseum-web
VERSION ?= 0.1.0

.PHONY: help setup build test fake api ui run image chart clean

help:
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  %-8s %s\n", $$1, $$2}'

setup: ## Install the Python and Node dependencies
	cd backend && python3 -m venv .venv && .venv/bin/pip install --find-links vendor -e ".[dev]"
	cd frontend && npm ci

build: ## Build the web UI into frontend/dist (served by the Python server)
	cd frontend && npm run build

test: ## Run the backend tests and the UI type check
	cd backend && .venv/bin/pytest -q
	cd frontend && npm run typecheck

fake: ## Run a fake ChartMuseum with sample charts on :8090
	$(PY) backend/tests/serve_fake.py --port 8090

api: ## Run the server on :8080, pointing at the fake ChartMuseum
	CHARTMUSEUM_URL=http://127.0.0.1:8090 CHARTMUSEUM_NAME="Local fake" backend/.venv/bin/chartmuseum-web

ui: ## Run the UI with hot reload on :5173 (needs `make api`)
	cd frontend && npm run dev

run: build ## Build the UI and serve everything on :8080 (set CHARTMUSEUM_URL first)
	backend/.venv/bin/chartmuseum-web

image: ## Build the container image
	docker build -t $(IMAGE):$(VERSION) .

chart: ## Package the Helm chart into dist/
	helm lint deploy/chartmuseum-web
	helm package deploy/chartmuseum-web -d dist

clean:
	rm -rf frontend/dist dist
