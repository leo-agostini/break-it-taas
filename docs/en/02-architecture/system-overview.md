# System Overview

What Break It TaaS is, how its pieces are split, and what it is built with.
The authoritative table of **where each piece runs** lives in
[`05-operations/local-environment.md`](../05-operations/local-environment.md) —
this document states the shape, that one states the addresses.

## About The Project

Break It TaaS is a test-as-a-service application for defining load test cases, dispatching Kubernetes runner jobs, hitting a target API, and collecting signed runner callbacks/results.

Local development is one command: `./ops/dev-up.sh` (or `make up`).

Almost everything runs in Docker Compose — the API, the frontend, PostgreSQL, and the load target the tests hit. Only two things live outside it. The **outbox worker** runs on your host, because it dispatches Kubernetes Jobs and needs your kubeconfig. The **k6 runner Jobs** run in a local [kind](https://kind.sigs.k8s.io/) cluster, because dispatching Jobs is what the product does; there is no Compose-backed queue to fall back on.

The cluster is named `taas-dev`, with kubectl context `kind-taas-dev`. It runs *only* runner Jobs — nothing is served from it into the host, so it needs no ingress controller and no published ports. kind replaced k3d so that local scheduling behavior predicts a managed cluster's; see [ADR-005](../03-decisions/ADR-005-kind-over-k3d-for-local-cluster.md).

Note that kind's default CNI (kindnetd) accepts `NetworkPolicy` objects but does not enforce them. Do not use this cluster to validate network isolation.

The repository is an npm workspace with `backend/` and `frontend/` applications plus `ops/` scripts for local Kubernetes workflows.

## Tech Stack

Frontend:

- React 19
- React Router 7
- Vite
- Tailwind CSS
- Radix UI
- SWR
- Jotai
- Axios

Backend:

- AdonisJS v7 on Node.js 24 (modular monolith, see [`backend-architecture.md`](backend-architecture.md))
- PostgreSQL with Lucid
- VineJS
- Session auth (`@adonisjs/auth` + `@adonisjs/session`)
- Japa
- Kubernetes client
- k6 runner jobs

