# Project Documentation

> Read this in: [Português](../pt-BR/README.md) · **English**

Documentation base for the final paper. This tree is the **translation** of
[`../pt-BR/`](../pt-BR/README.md), which is canonical — edit the Portuguese
document first, then sync the English one in the same pull request.

## 00-context — problem and context

- [`00-context/problem-statement.md`](00-context/problem-statement.md) — pain point, system objective, and current scope

## 01-product — requirements

- [`01-product/requirements-catalog.md`](01-product/requirements-catalog.md) — full baseline catalog (RF01–RF15, RNF01–RNF15)
- [`01-product/functional-requirements.md`](01-product/functional-requirements.md) — functional requirements and coverage state
- [`01-product/non-functional-requirements.md`](01-product/non-functional-requirements.md) — non-functional requirements and measurable targets

## 02-architecture — architecture

- [`02-architecture/system-overview.md`](02-architecture/system-overview.md) — what the system is, how the pieces split, and the stack
- [`02-architecture/backend-architecture.md`](02-architecture/backend-architecture.md) — AdonisJS modular MVC monolith with an isolated domain core
- [`02-architecture/frontend-architecture.md`](02-architecture/frontend-architecture.md) — feature-based/vertical-slice frontend architecture
- [`02-architecture/domain-boundaries.md`](02-architecture/domain-boundaries.md) — the boundary between domain and HTTP
- [`02-architecture/hmac-explained.md`](02-architecture/hmac-explained.md) — HMAC applied to the runner callback
- [`02-architecture/outbox-worker-spec.md`](02-architecture/outbox-worker-spec.md) — outbox worker spec

## 03-decisions — ADRs and tradeoffs

- [`03-decisions/ADR-001-transactional-outbox.md`](03-decisions/ADR-001-transactional-outbox.md) — transactional outbox for `TestRun` dispatch
- [`03-decisions/ADR-002-domain-model-independent-from-k6.md`](03-decisions/ADR-002-domain-model-independent-from-k6.md) — domain model independent from k6
- [`03-decisions/ADR-003-error-boundary-and-http-mapping.md`](03-decisions/ADR-003-error-boundary-and-http-mapping.md) — error boundary between domain and HTTP
- [`03-decisions/ADR-004-cross-domain-httponly-cookie-auth.md`](03-decisions/ADR-004-cross-domain-httponly-cookie-auth.md) — httpOnly cookie auth across independent public domains (superseded by ADR-008)
- [`03-decisions/ADR-005-kind-over-k3d-for-local-cluster.md`](03-decisions/ADR-005-kind-over-k3d-for-local-cluster.md) — kind instead of k3d for the local cluster
- [`03-decisions/ADR-006-compose-first-local-environment.md`](03-decisions/ADR-006-compose-first-local-environment.md) — local environment via Docker Compose, cluster for Jobs only
- [`03-decisions/ADR-007-adonis-modular-monolith.md`](03-decisions/ADR-007-adonis-modular-monolith.md) — backend as an AdonisJS modular MVC monolith, with an isolated domain core
- [`03-decisions/ADR-008-session-auth.md`](03-decisions/ADR-008-session-auth.md) — AdonisJS session authentication
- [`03-decisions/ADR-009-observability-collected-outside-cluster.md`](03-decisions/ADR-009-observability-collected-outside-cluster.md) — observability collected from outside the cluster, Faro in the frontend
- [`03-decisions/ADR-010-gcp-deployment-topology.md`](03-decisions/ADR-010-gcp-deployment-topology.md) — GCP deployment topology (Autopilot + Cloud Run + Cloud SQL) and the session cookie on the parent domain

## 04-quality — quality and traceability

- [`04-quality/quality-gates.md`](04-quality/quality-gates.md) — local (Husky) and CI (GitHub Actions) gates
- [`04-quality/traceability-matrix.md`](04-quality/traceability-matrix.md) — requirement → implementation → evidence matrix

## 05-operations — local and cloud operations

- [`05-operations/local-environment.md`](05-operations/local-environment.md) — prerequisites, install, bringing the stack up, and running pieces by hand
- [`05-operations/scripts-reference.md`](05-operations/scripts-reference.md) — every `ops/` and package script, with prerequisites
- [`05-operations/testing-and-troubleshooting.md`](05-operations/testing-and-troubleshooting.md) — test suites and failure diagnosis
- [`05-operations/kubernetes-basics.md`](05-operations/kubernetes-basics.md) — project-focused Kubernetes primer
- [`05-operations/load-testing-study-guide.md`](05-operations/load-testing-study-guide.md) — load testing and k6 study guide
- [`05-operations/observability.md`](05-operations/observability.md) — how to turn on local observability and what each dashboard shows
- [`05-operations/deploy-gcp.md`](05-operations/deploy-gcp.md) — step-by-step GCP deploy (GKE Autopilot for the runners, Cloud Run, Cloud SQL)
- [`05-operations/feed-api-targets.md`](05-operations/feed-api-targets.md) — social feed target APIs in JavaScript, Go, Python, and Rust, and suggested test cases
- [`05-operations/benchmark-capacidade.md`](05-operations/benchmark-capacidade.md) — benchmark that finds each target's load limit per language and vCPU, with CSV output

## Language-neutral material

- [`../assets/`](../assets/) — shared diagrams and images

## AI resources

AI agent instructions live in [`CLAUDE.md`](../../CLAUDE.md) and
[`AGENTS.md`](../../AGENTS.md) at the repository root (in English), which
reference the project skills in [`.claude/skills/`](../../.claude/skills/).
