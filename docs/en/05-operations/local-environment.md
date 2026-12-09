# Local Environment

Prerequisites, installation, and every way to bring the stack up or run its
pieces by hand. For the conceptual split, see
[`02-architecture/system-overview.md`](../02-architecture/system-overview.md).

## Prerequisites

- Node.js 24+ (`nvm install && nvm use` picks it up from `.nvmrc`)
- npm 11+
- Docker
- PostgreSQL 16, Docker Compose, or in-cluster PostgreSQL
- kubectl
- kind
- curl
- make (optional; the Makefile targets wrap the `ops/` scripts)

## Install Dependencies

Run from the repository root:

```bash
npm install
```

If shell scripts are not executable in your checkout, make them executable once:

```bash
chmod +x ops/*.sh ops/kind/*.sh ops/k8s/*.sh
```

## Run Everything

One command brings up the whole environment and leaves the outbox worker
running in the foreground:

```bash
./ops/dev-up.sh          # or: make up
```

It does five things, in order:

1. creates the kind cluster if it does not exist, and applies the `app` and
   `tests` namespaces
2. builds the k6 runner image and loads it into the cluster
3. starts the Compose stack — API, frontend, PostgreSQL, and the load target
4. waits for the API to report healthy
5. runs the outbox worker on your machine, in the foreground

Ctrl-C stops the worker and leaves everything else up. To tear down:

```bash
./ops/dev-down.sh              # stop Compose, keep the cluster
./ops/dev-down.sh --cluster    # also delete the cluster
./ops/dev-down.sh --volumes    # also drop the PostgreSQL volume
```

Pass `SKIP_WORKER=1` if you want the stack without the worker attached — useful
when you would rather run it from your editor or a debugger.

### Observability (opt-in)

```bash
OBSERVABILITY=1 ./ops/dev-up.sh   # or: make up-obs
```

This adds Grafana (`http://localhost:3002`, `admin`/`admin`), Prometheus,
Loki, Tempo, Alloy and kube-state-metrics, turns on the API's OpenTelemetry
SDK, and builds the frontend with Grafana Faro. The **Break It TaaS** folder in
Grafana has five dashboards:

- **Services Overview:** API requests in the last minute, errors and error
  rate, latency, and CPU/memory/disk/network per container, plus PostgreSQL and
  logs.
- **Test Runners:** active, pending, succeeded and failed runner containers,
  their resources and their logs.
- **Frontend:** sessions, page views, exceptions, console and API errors, and
  Core Web Vitals.
- **Outbox Worker:** whether the worker is up, the outbox backlog and the age
  of its oldest event (read from PostgreSQL, so it stays right while the
  worker is down), dispatch outcomes and durations, the worker's Node.js
  runtime, and its logs.
- **Logs Explorer:** every log source in one place.

The cluster is read from outside with a read-only ServiceAccount, so it still
runs only runner Jobs. See
[ADR-009](../03-decisions/ADR-009-observability-collected-outside-cluster.md)
and [`observability.md`](observability.md).

### Where each piece runs

| Piece | Runs in | Reachable at |
| --- | --- | --- |
| API | Docker Compose | `http://localhost:3001` |
| Frontend | Docker Compose | `http://localhost:3000` |
| PostgreSQL | Docker Compose | `postgres://postgres:postgres@localhost:5432/app` |
| Load target (the API under test) | Docker Compose | `http://localhost:8080` |
| k6 runner Jobs | kind cluster `taas-dev` | namespace `app` |
| Outbox worker | your host | — |

The worker is the one piece that cannot run in Compose: it dispatches
Kubernetes Jobs, so it needs your kubeconfig. That is the whole reason
`dev-up.sh` ends by starting it rather than handing the job to Compose.

The cluster runs *only* runner Jobs. Nothing is served from it into the host, so
it needs no ingress controller, no load balancer, and no published ports.

### How runner pods reach the host

Runner pods run inside the cluster and cannot reach `localhost`. Both things
they call — the callback endpoint on the API, and the load target — are
published on the host, so they go through the kind network's gateway (usually
`172.18.0.1`, assigned by Docker rather than fixed). `dev-up.sh` resolves that
address and prints it; the integration suite resolves it the same way.

If callbacks are not arriving, probe the path directly:

```bash
bash ops/kind/probe-callback.sh
```

### Running pieces by hand

The API and frontend are ordinary Compose services:

```bash
docker compose up -d postgres backend
docker compose logs -f backend
```

To run the API from source instead of the image, stop the Compose service and
use the workspace script:

```bash
docker compose stop backend
npm run api
```

Migrations run from the host against `DATABASE_URL`:

```bash
npm --workspace backend run migrate:latest
```

### Backend environment

`backend/.env` drives the host-run API/worker and the integration suite. Copy
`backend/.env.example`, generate `APP_KEY` with `node ace generate:key` (from
`backend/`), and fill in the secrets. Required values:

```bash
PORT=3001
HOST=0.0.0.0
LOG_LEVEL=info
APP_KEY=...
APP_URL=http://localhost:3001
SESSION_DRIVER=cookie
RUNNER_SHARED_SECRET=...
RUNNER_CALLBACK_BASE_URL=http://<kind-gateway>:3001
DATABASE_URL=postgres://postgres:postgres@localhost:5432/app
```

Optional values:

- `KUBERNETES_CONTEXT` has no default and must be set (`kind-taas-dev` locally). The worker fails at startup rather than silently dispatching Jobs to kubectl's current context. `dev-up.sh` sets it for you.
- `KUBERNETES_NAMESPACE` defaults to `app`.
- `RUNNER_IMAGE` defaults to `breakit-k6-runner:local`.
- `RUNNER_RUNTIME_CLASS` and `RUNNER_NODE_SELECTOR` are empty locally; managed clusters use them to pin runner pods (e.g. GKE Sandbox: `gvisor` with `sandbox.gke.io/runtime=gvisor`).
- `CORS_ORIGIN` defaults to `*` (reflects the request origin; local dev only) and takes a comma-separated allowlist in production.
- `SESSION_SAMESITE` defaults to `lax` and `SESSION_SECURE` to on in production; cross-domain deployments use `SESSION_SAMESITE=none` (see ADR-008).
- Tests read `backend/.env.test` on top of `.env`; it points at a separate `app_test` database that the functional suite creates and migrates.


## Run The Frontend

For local frontend development against a local backend:

```bash
export VITE_API_URL='/api'
export VITE_API_PROXY_TARGET='http://localhost:3001'
npm --workspace frontend run dev
```

For a production-style local frontend run:

```bash
npm --workspace frontend run build
npm --workspace frontend run start
```

The frontend is never deployed to the cluster — `ops/dev-up.sh` serves it from Compose on `http://localhost:3000`. To run just that service:

```bash
docker compose up -d frontend
```

It builds from the repo root, because `frontend/Dockerfile` copies `tsconfig.base.json` from the workspace root.

