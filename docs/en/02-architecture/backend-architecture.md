# Backend Architecture

> This document describes the architecture **as already implemented** in `backend/src`, derived from the source code (it is not a proposal). It serves as a reference for AI agents and new contributors.

## Overview

The backend follows **Clean Architecture / Ports & Adapters**, with three layers and a strict dependency rule: `infra` depends on `application`, `application` depends on `domain`, and **`domain` depends on nothing**. No inner layer knows about an outer layer.

```
backend/src/
  domain/        # pure business rules, no I/O, no HTTP, no framework
  application/   # use cases, orchestration, ports (interfaces)
  infra/         # concrete adapters: HTTP (Elysia), DB (Knex), queue (k8s), config
  tests/         # mirrors the structure above
```

Runtime: **Bun**. HTTP framework: **Elysia**. Database: **PostgreSQL** via **Knex** (query builder + migrations, no ORM). Execution queue: **Kubernetes Jobs** via the official client. Authentication: **JWT** (access + refresh) with httpOnly cookies.

There are two entry processes, both reading from the same `domain`/`application`:

- `src/index.ts` — Elysia HTTP server (public, protected, and internal API).
- `src/worker.ts` — standalone worker that dispatches outbox events by polling (`OutboxDispatcherWorker`, 5s interval), without depending on the HTTP process.

## The `domain/` layer

Contains business rules only, with no dependency on protocol, framework, or infrastructure.

- `entities/` — `User`, `Organization`, `TestCase`, `TestRun`, `OutboxEvent`. Entities expose state-transition methods (e.g. `TestRun.create()`, `run.queue()`).
- `vos/` (value objects) — `LoadProfile`, `Stage`, `Step`, `ThresholdPolicy`, `ExecutionPolicy`, `AuthStrategy`, `TargetSystem`. They model the load test in an **engine-agnostic** way (see [ADR-002](../03-decisions/ADR-002-domain-model-independent-from-k6.md)): mapping to k6 happens only at the infrastructure edge.
- `errors/` — `BaseError` and custom errors (`NotFoundError`, `AuthorizationError`, `ValidationError`, etc.) carry only `code`, `message`, `description`, `help` — **no `httpStatus`** (see [ADR-003](../03-decisions/ADR-003-error-boundary-and-http-mapping.md)).
- `events/` — domain payloads (`TestRunEvents`, `outbox-event-map.ts`) published through the outbox.
- `services/` — domain rules that do not belong to a single entity (e.g. `load-profile-compatibility-policy.ts`, `password-hasher.ts`).

Rule of thumb: if a file in `domain/` needs to import something from `infra/` or an HTTP library, that is a sign of a layer leak.

## The `application/` layer

Orchestrates use cases by combining domain entities with **ports** (interfaces) that infrastructure implements.

- `use-cases/` — one file per use case (`CreateNewTestRunUseCase`, `CompleteTestRunFromCallbackUseCase`, `LoginUserUseCase`, etc.), each with a single public `execute()` method. A use case receives repositories/ports through **constructor injection** and knows nothing about Elysia, Knex, or Kubernetes — only the interfaces in `ports/` and `repositories/`.
- `ports/` — interfaces that infrastructure implements: `UnitOfWork` (transaction), `TestRunQueue` (run publishing), `ActorContext` (authenticated user identity).
- `repositories/` — persistence interfaces (`TestCaseRepository`, `TestRunRepository`, `OutboxRepository`, `UserRepository`, `ResultRepository`, `TestRunMetricsRepository`). The concrete implementation (Knex) lives in `infra/db/repositories/`.
- `services/` — application services that span use cases, e.g. `JwtAuthService`.
- `validators/` — use-case-specific input validation.
- `projections/` — data transformation for reads (e.g. `normalize-k6-result-metrics.ts` normalizes raw k6 metrics into the report format).
- `errors/http-error-mapper.ts` — the single place that translates a domain error into an HTTP status. See `domain-boundaries.md`.
- `workers/outbox-dispatcher-worker.ts` — the worker logic (independent of the polling loop, which lives in `src/worker.ts`).

A typical use case follows this shape (`create-new-test-run.ts`):

```ts
export class CreateNewTestRunUseCase {
  constructor(
    private unitOfWork: UnitOfWork,
    private testCaseRepository: TestCaseRepository,
    private testRunRepository: TestRunRepository,
    private outboxRepository: OutboxRepository,
  ) {}

  async execute(testCaseId: UUID, actor: ActorContext): Promise<TestRun> {
    // 1. load and validate domain/authorization rules
    // 2. open a transaction via UnitOfWork
    // 3. persist the entity + enqueue an OutboxEvent in the SAME transaction
    // 4. return the domain entity (not an HTTP DTO)
  }
}
```

The **Transactional Outbox** pattern (see [ADR-001](../03-decisions/ADR-001-transactional-outbox.md)) guarantees that the state change and the event publication never become inconsistent: both happen in the same database transaction; `worker.ts` dispatches the pending events asynchronously.

## The `infra/` layer

Concrete implementations of the ports/interfaces defined in `application/`.

- `http/` — Elysia adapter:
  - `container.ts` — **composition root**: instantiates repositories, services, and use cases and assembles the `AppContainer` (manual constructor DI, no DI framework).
  - `routes/` — `public-routes.ts`, `protected-routes.ts` (authentication required via `authenticator.ts`), `internal-routes.ts` (runner callback, authenticated by HMAC signature).
  - `controllers/` — thin functions that receive `AppContainer` and delegate to the use case's `execute()`; they contain no business logic.
  - `middlewares/authenticator.ts` — extracts and validates the JWT from header/cookie, produces an `ActorContext`.
  - `security/runner-callback-signature.ts` — validates the HMAC of the k6 runner callback (see [hmac-explained.md](hmac-explained.md)).
- `db/` — Knex adapter: `knex.ts` (connection), `knex-unit-of-work.ts` (implements `UnitOfWork`), `repositories/knex-*.ts` (implement the `application/repositories` interfaces), `migrations/`.
- `k8s/kubernetes-job-client.ts` — creates/watches the Kubernetes Jobs that run the k6 runner.
- `queue/kubernetes-test-run-queue.ts` — implements `TestRunQueue`, translating a domain `TestRun` into a Kubernetes Job.
- `config/env.ts` — environment variable reading and validation (single source of configuration).

### Authentication across independent domains

`JwtAuthService` issues an `access_token` (15 min) and a `refresh_token` (7 days) as `httpOnly` cookies (`infra/http/cookies.ts`); `authenticateRequest` (`infra/http/middlewares/authenticator.ts`) accepts either the cookie or an `Authorization: Bearer` header. Because the frontend is published on a different public domain from the backend (with no shared ingress unifying the two origins), these cookies must be configured for cross-site use: `COOKIE_SAMESITE=None`, `COOKIE_SECURE=true`, and `CORS_ORIGIN` pinned to the frontend's real origin (never `*`, which exists only as a local-dev convenience — `index.ts` reflects the request's `Origin` only when `CORS_ORIGIN` is left as `*`). `COOKIE_DOMAIN` stays unset, since frontend and backend do not share a parent domain. The full decision and the accepted tradeoff (Safari blocks third-party cookies by default) are in [ADR-004](../03-decisions/ADR-004-cross-domain-httponly-cookie-auth.md).

## End-to-end flow: creating and running a `TestRun`

1. An authenticated client calls `POST /api/test-runs/:testCaseId` (`protected-routes.ts`).
2. `createTestRunController` delegates to `CreateNewTestRunUseCase.execute()`.
3. The use case validates ownership of the `TestCase`, creates the `TestRun` entity (`status: queued`) and an `OutboxEvent`, and persists both in the same transaction (`UnitOfWork`).
4. `OutboxDispatcherWorker` (the `worker.ts` process) polls the outbox, finds the pending event, and uses `KubernetesTestRunQueue.publish()` to create a Kubernetes Job via `KubernetesJobClient`.
5. The k6 runner, once finished, calls the internal callback (`internal-routes.ts`), authenticated by HMAC.
6. `CompleteTestRunFromCallbackUseCase` persists the result, normalizes metrics (`normalize-k6-result-metrics.ts`), and updates the `TestRun` status.
7. The client queries `GET /api/test-runs/:testRunId/report`, served by `GetTestRunReportUseCase`.

## Tests (`src/tests/`)

The test tree mirrors `domain/`, `application/` (via `use-cases/`), and `infra/`. Use cases are tested with **in-memory repositories** (`tests/mocks/in-memory-*-repository.ts`), which is only possible because use cases depend on interfaces, never on Knex implementations. There is an integration test (`tests/integration/test-run-cluster-flow.spec.ts`) that exercises the outbox → Kubernetes Job flow.

## Rules for new code

- A new use case goes in `application/use-cases/`, receives dependencies through the constructor (never instantiates a Knex repository directly), and does not reference Elysia.
- A new form of persistence or queueing is a new implementation of an existing interface in `application/ports/` or `application/repositories/`, placed under `infra/`.
- Business errors are thrown as subclasses of `BaseError` in `domain/errors/`; mapping to HTTP is the exclusive responsibility of `application/errors/http-error-mapper.ts` — never `set.status` directly in a use case.
- Any state change that must trigger an asynchronous effect (queue, notification) uses the outbox pattern: persist state + event in the same transaction, never "fire-and-forget" side effects inside the use case.
