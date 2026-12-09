# Break It TaaS

Break It TaaS is a test-as-a-service application for defining load test cases, dispatching Kubernetes runner jobs, hitting a target API, and collecting signed runner callbacks/results.

The repository is an npm workspace: `backend/` (AdonisJS v7 API and outbox worker, on Node.js 24), `frontend/` (React 19 + React Router 7), and `ops/` (scripts for the local Kubernetes workflow).

Almost everything runs in Docker Compose. Only two things live outside it: the **outbox worker** runs on your host because it dispatches Kubernetes Jobs and needs your kubeconfig, and the **k6 runner Jobs** run in a local [kind](https://kind.sigs.k8s.io/) cluster named `taas-dev`.

## Quick Start

Requires Node.js 24+, npm 11+, Docker, kubectl, kind, and curl.

```bash
npm install
./ops/dev-up.sh          # or: make up
```

`dev-up.sh` creates the kind cluster, builds and loads the k6 runner image,
starts the Compose stack, waits for the API to report healthy, and then runs the
outbox worker in the foreground. Ctrl-C stops the worker and leaves the rest up.

| Piece | Reachable at |
| --- | --- |
| Frontend | `http://localhost:3000` |
| API | `http://localhost:3001` |
| Load target (the API under test) | `http://localhost:8080` |
| PostgreSQL | `postgres://postgres:postgres@localhost:5432/app` |
| k6 runner Jobs | kind cluster `taas-dev`, namespace `app` |
| Outbox worker | your host |

```bash
npm run smoke                  # one pass/fail signal for the whole chain
./ops/dev-down.sh              # stop Compose, keep the cluster
./ops/dev-down.sh --cluster    # also delete the cluster
```

Full prerequisites, environment variables, manual runs, and the script
reference: [`docs/en/05-operations/local-environment.md`](docs/en/05-operations/local-environment.md).

## Documentation

All project documentation lives under [`docs/`](docs/README.md) in two mirrored
language trees. Portuguese is canonical; English is the translation.

- **Português (canônico)** — [`docs/pt-BR/README.md`](docs/pt-BR/README.md)
- **English** — [`docs/en/README.md`](docs/en/README.md)

Useful entry points:

- [`en/02-architecture/system-overview.md`](docs/en/02-architecture/system-overview.md) — what the system is and what it is built with
- [`en/02-architecture/backend-architecture.md`](docs/en/02-architecture/backend-architecture.md) — AdonisJS modular MVC monolith with an isolated domain core
- [`en/02-architecture/frontend-architecture.md`](docs/en/02-architecture/frontend-architecture.md) — feature-based/vertical-slice frontend
- [`en/03-decisions/ADR-005-kind-over-k3d-for-local-cluster.md`](docs/en/03-decisions/ADR-005-kind-over-k3d-for-local-cluster.md) — why kind
- [`en/05-operations/kubernetes-basics.md`](docs/en/05-operations/kubernetes-basics.md) — project-focused Kubernetes primer
- [`en/05-operations/scripts-reference.md`](docs/en/05-operations/scripts-reference.md) — every ops and npm script

## For AI Agents

Agent instructions live at the repository root in English: [`CLAUDE.md`](CLAUDE.md)
and [`AGENTS.md`](AGENTS.md), which reference the project skills in
[`.claude/skills/`](.claude/skills/).
