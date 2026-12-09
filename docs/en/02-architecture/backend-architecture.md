# Backend Architecture

> This document describes the architecture **as already implemented** in `backend/`, derived from the source code (it is not a proposal). It serves as a reference for AI agents and new contributors. The decision and its alternatives are in [ADR-007](../03-decisions/ADR-007-adonis-modular-monolith.md).

## Overview

The backend is an **AdonisJS v7 modular MVC monolith** (Node.js 24). The code is split by **business module**, not by technical layer; inside each module there are Adonis-style controllers, models, services, and validators, plus a `domain/` folder with the business rules in plain TypeScript.

```
backend/
  adonisrc.ts            providers, preloads, test suites
  start/env.ts           validated environment variable schema (single source of configuration)
  start/kernel.ts        middleware stacks (cors, bodyparser, session, auth)
  start/routes.ts        only imports each module's routes.ts
  config/                app, database (pg), session, auth, cors, hash (argon2), bodyparser
  providers/app_provider.ts   binds ports to implementations (TestRunQueue → Kubernetes)
  commands/              Ace commands: outbox:work (worker)
  database/migrations/   Lucid migrations
  app/
    exceptions/handler.ts     turns any exception into an HTTP response
    middleware/               auth, force JSON, container bindings
    modules/
      shared/        domain/ (errors, types, ids), http/ (error mapping, actor, serialization), health
      identity/      users, organizations, session
      load_testing/  test cases, test runs, results, metrics, runner callback
      runner/        Kubernetes adapter + TestRunQueue port + HMAC signature
      outbox/        transactional outbox
  tests/{unit,functional,integration}/
```

Database: **PostgreSQL** via **Lucid**. Execution queue: **Kubernetes Jobs** via the official client. Authentication: **Adonis session** in an `httpOnly` cookie ([ADR-008](../03-decisions/ADR-008-session-auth.md)). Tests: **Japa**.

There are two entry processes, both on the same code:

- `node bin/server.js` (dev: `node ace serve --hmr`) — HTTP server.
- `node ace outbox:work` — a worker that polls and dispatches outbox events (5 s, batches of 50), independent of the HTTP process. It runs on the host because it creates Jobs and needs a kubeconfig ([ADR-006](../03-decisions/ADR-006-compose-first-local-environment.md)).

## Anatomy of a module

```
modules/load_testing/
  domain/        pure rules: value objects, policies, lifecycle, projections
  models/        Lucid models (persistence + methods that apply the domain)
  services/      module operations; open transactions, orchestrate models and domain
  validators/    VineJS schemas (request structure)
  controllers/   thin: validate, call a service, return a presenter
  presenters/    build the response body field by field
  routes.ts      the only URLs the module knows about
```

A typical flow (`POST /api/test-cases`):

```ts
// controllers/test_cases_controller.ts
async store(ctx: HttpContext) {
  const payload = await ctx.request.validateUsing(createTestCaseValidator); // Vine: structure
  const { testCase, run } = await this.testCases.create(payload, actorOf(ctx));
  ctx.response.status(201);
  return { testCaseId: testCase.id, testRunId: run.id };
}

// services/test_case_service.ts
async create(draft, actor) {
  assertActorMayOwn(draft, actor);                       // domain
  const definition = buildTestCaseDefinition(draft);     // domain: cross-field rules
  return db.transaction(async (trx) => {
    const testCase = TestCase.fromDefinition(definition);
    testCase.useTransaction(trx);
    await testCase.save();
    const run = await this.runs.request(testCase.id, trx); // QUEUED run + outbox event, same transaction
    return { testCase, run };
  });
}
```

Services receive dependencies through **constructor injection** (`@inject()`), resolved by the Adonis container.

## The domain core (`modules/*/domain/`)

What was kept isolated from the framework, and why:

- **`load_testing/domain/vos/`** — `LoadProfile`, `Stage`, `Step`, `ThresholdPolicy`, `ExecutionPolicy`, `AuthStrategy`, `TargetSystem`. They model the load test in an **engine-agnostic** way ([ADR-002](../03-decisions/ADR-002-domain-model-independent-from-k6.md)); the mapping to k6 happens only in the runner.
- **`load_testing/domain/test_case_definition.ts`** — `buildTestCaseDefinition` applies the rules that span several fields: preset × explicit profile, test type ↔ load mode compatibility, BREAKPOINT requirements, a timeout long enough for the profile's duration. `assertActorMayOwn` defines who may own a test case.
- **`load_testing/domain/test_run_status.ts`** — the `TestRun` lifecycle as pure transitions; the `TestRun` model only applies the result and stamps timestamps.
- **`load_testing/domain/k6_result_metrics.ts`** — normalizes the raw k6 summary into report metrics.
- **`outbox/domain/`** — event catalog and retry policy with exponential backoff.
- **`identity/domain/`** — password policy and profile invariants.
- **`shared/domain/`** — `BaseError` and custom errors (`NotFoundError`, `ValidationError`, ...), which carry only `code`, `message`, `description`, `help` — **no HTTP status** ([ADR-003](../03-decisions/ADR-003-error-boundary-and-http-mapping.md)).

Rule of thumb: a file in `domain/` does not import `@adonisjs/*`, models, services, or anything that does I/O. It may import another module's `domain/`.

## Module boundaries

- Dependency graph, with no cycles: `identity → shared`; `load_testing → outbox, runner, shared`; `outbox → shared`; `runner → shared`.
- A module uses another **only** through its `services/` or `domain/` (and `runner` through the `TestRunQueue` port). It never imports another module's models or controllers.
- `runner` defines its own input types (`RunnerJob`), structural and JSON-shaped, so it does not depend on the `load_testing` domain.
- `outbox` does not know what an event means: the `outbox:work` command registers, for each type, the consuming module's handler (`test-run.requested` → `load_testing`'s `RunDispatchService`).

## Errors and HTTP

`app/exceptions/handler.ts` delegates to `#modules/shared/http/error_mapper`, **the single point** that turns an error into an HTTP status. Framework errors are folded into the same body `{ error: { code, message, description?, help? } }`:

| Source                                        | Status | `code`                  |
|-----------------------------------------------|--------|-------------------------|
| `ValidationError` / VineJS failure            | 422    | `VALIDATION_ERROR`      |
| `AuthenticationError` / no session / invalid login | 401 | `AUTHENTICATION_ERROR` |
| `AuthorizationError`                          | 403    | `AUTHORIZATION_ERROR`   |
| `NotFoundError`                               | 404    | `NOT_FOUND`             |
| `InvariantViolationError`                     | 409    | `INVARIANT_VIOLATION`   |
| unknown route                                 | 404    | body `{ status: 'not_found' }` |
| anything else                                 | 500    | `INTERNAL_SERVER_ERROR` |

Only 5xx responses are logged as errors.

## Authentication and the runner callback

- Routes under `/api/test-cases` and `/api/test-runs` use `middleware.auth()` (session guard). `actorOf(ctx)` turns the session user into an `ActorContext` before any service is called.
- `POST /api/internal/test-runs/callback` does not use the session: it is authenticated by an **HMAC over the exact request bytes** (`request.raw()`, kept by the bodyparser), verified before the body is used for anything ([hmac-explained.md](hmac-explained.md)).

## End-to-end flow: creating and running a `TestRun`

1. An authenticated client calls `POST /api/test-runs/:testCaseId` (or creates a test case, which already produces the first run).
2. `TestRunService` checks ownership of the test case, creates the `TestRun` (`QUEUED`), and writes a `test-run.requested` event to the outbox **in the same transaction** ([ADR-001](../03-decisions/ADR-001-transactional-outbox.md)).
3. `outbox:work` claims pending events with `for update skip locked` and calls `RunDispatchService`, which publishes the run through `TestRunQueue` (the `KubernetesTestRunQueue` implementation) and marks the run `RUNNING`. Failures go back to `PENDING` with backoff; after 8 attempts the event becomes `FAILED`.
4. The k6 runner, when it finishes, calls the signed internal callback.
5. `RunCompletionService` completes the run (repeated callbacks are accepted with no effect) and stores the raw result and the normalized metrics projection.
6. The client reads `GET /api/test-runs/:testRunId/report`.

## Tests (`backend/tests/`)

- `unit/` — the domain core and the `runner` adapter (Job manifest, scheduling, HMAC, k8s client). No database.
- `functional/` — real HTTP requests against the test server and Postgres in a separate **`app_test`** database (`.env.test`), created and migrated automatically; tables truncated between tests. The outbox dispatcher is tested with a fake `TestRunQueue` via `container.swap`.
- `integration/` — the full flow against the `ops/dev-up.sh` environment (API → outbox → worker → Job in kind → callback). Only runs with `RUN_CLUSTER_INTEGRATION=1` (`npm run smoke`).

## Rules for new code

- New code goes in the module that owns the concept. If there is no clear owner, discuss before creating a module.
- A business rule that can be expressed without a database goes in `domain/`, with a unit test; the model or service calls it.
- Controllers contain no business rules and do not access models directly: they validate, call a service, and return a presenter.
- Business errors are subclasses of `BaseError` in `shared/domain/errors.ts`; mapping to HTTP is solely the `error_mapper`'s job — never `response.status()` to signal an error inside a service.
- Any state change that must trigger an asynchronous effect uses the outbox: `OutboxService.enqueue(event, trx)` in the change's transaction, never "fire-and-forget" side effects.
- New implementations of ports (e.g., another execution queue) are registered in `providers/app_provider.ts`.
