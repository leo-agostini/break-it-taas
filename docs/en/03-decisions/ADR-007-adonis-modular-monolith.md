# ADR-007: Backend as an AdonisJS modular MVC monolith, with an isolated domain core

## Status
Accepted

## Date
2026-10-24

## Context

The backend was a Bun + Elysia application organized in strict Clean
Architecture (`domain/` → `application/` → `infra/`): 12 use cases with a single
`execute()`, 6 repository interfaces with Knex implementations, a `UnitOfWork`
port, in-memory repositories for testing, and a hand-written DI container
(`infra/http/container.ts`).

That structure charged a high price for the size of the system: every operation
crossed controller → use case → repository interface → Knex implementation →
row↔entity mapping, and almost everything a web framework solves (validation,
authentication, session, CORS, migrations, CLI commands, test runner) was custom
code. The goal of the change is a backend with framework conventions (MVC),
organized by business module, **without losing** the domain rules that actually
matter and that are testable without a database today.

## Decision

1. **Framework: AdonisJS v7 on Node.js 24.** Adonis provides, in an integrated
   way, what used to be custom code: Lucid (ORM over Knex), VineJS
   (validation), `@adonisjs/auth` + `@adonisjs/session`, CORS, Ace (commands),
   and Japa (tests). Adonis only officially supports Node, so the backend leaves
   Bun; v7 requires Node ≥ 24 (`.nvmrc` at the root).

2. **Modular monolith.** The code lives in `backend/app/modules/<module>/`, each
   module with its own `controllers/`, `models/`, `services/`, `validators/`,
   `presenters/`, `routes.ts`, and `domain/`:

   | Module         | Responsibility                                                                    |
   |----------------|-----------------------------------------------------------------------------------|
   | `shared`       | domain errors, common types, error→HTTP mapping, health                           |
   | `identity`     | users, organizations, login/session                                               |
   | `load_testing` | test cases, test runs, results, metrics, and the runner callback                  |
   | `runner`       | Kubernetes adapter (Job, scheduling, HMAC signature); exposes the `TestRunQueue` port |
   | `outbox`       | transactional outbox: enqueue, claim, reprocess with backoff                      |

   Dependency graph (no cycles): `identity → shared`,
   `load_testing → outbox, runner, shared`, `outbox → shared`,
   `runner → shared`. The `outbox:work` command is the composition root that
   binds the `test-run.requested` event type to the `load_testing` service — so
   `outbox` does not depend on whoever consumes its events.

3. **Test cases and test runs in the same module.** They were planned as
   separate modules, but each would depend on the other in both directions:
   listing test cases requires the run count, creating a test case already
   enqueues the first run in the same transaction, and creating a run requires
   checking ownership of the test case. They are a single bounded context
   (`load_testing`).

4. **Lucid in place of repositories.** The repository interfaces, the
   `UnitOfWork` port, and the in-memory repositories were removed. Services use
   the Lucid models directly and transactions via `db.transaction()`; the outbox
   is still written in the same transaction as the state change (ADR-001).

5. **Pure domain core preserved.** Each `modules/*/domain/` is TypeScript with
   no `@adonisjs/*`, no models, and no I/O:
   - load value objects and policies (`LoadProfile`, presets, type↔mode
     compatibility, BREAKPOINT, timeout × duration) — ADR-002 still holds;
   - `buildTestCaseDefinition`, which concentrates the cross-field rules that
     used to live in the creation use case;
   - the `TestRun` lifecycle as pure transitions
     (`queueTransition`/`startTransition`/`completeTransition`), applied by the
     model's methods;
   - the outbox retry/backoff policy and the k6 metrics projection;
   - the password policy and the user-profile invariants.

   These files keep unit tests that run without a database (`tests/unit`).

6. **Two-layer validation.** VineJS validates the request structure (types,
   ranges, union variants); rules that span several fields stay in the domain.
   The HTTP contract (routes and response bodies) was kept; the `presenters/`
   build responses field by field so as not to depend on Lucid's serialization
   strategy.

## Alternatives considered

### Keep repositories on top of Lucid
- Pros: preserves dependency inversion and the in-memory tests.
- Cons: keeps exactly the ceremony that motivated the change, now over an ORM
  that already handles persistence.
- Rejected: the testable value is in the domain rules, which stay pure.

### Move the domain rules into models and services
- Pros: the simplest "classic" MVC.
- Cons: rules such as load compatibility and the run lifecycle would need a
  database to be tested and would mix with persistence.
- Rejected: it would lose the isolation that ADR-002 protects.

### AdonisJS on Bun
- Rejected: not supported; Ace, the assembler/HMR, and Japa have known problems
  outside Node.

## Consequences

- The functional tests (`tests/functional`) use real Postgres in a separate
  `*_test` database (`.env.test`); the unit tests need no database.
- The outbox worker becomes the `node ace outbox:work` command; it keeps running
  on the host for the reasons in ADR-006.
- The database schema did not change: the Lucid migrations are 1:1 ports of the
  Knex ones (verified with `pg_dump --schema-only`). Databases already migrated
  by Knex are adopted by `node ace db:adopt-knex`, run automatically by the
  Compose `migrate` service. That command was removed later: a database migrated
  only by Knex and never adopted must be recreated.
- `GET /docs` (Elysia's Swagger) no longer exists; Adonis has no official
  OpenAPI generator. Reintroducing OpenAPI documentation is future work.
- Biome's `useImportType` rule is turned off in the backend: converting imports
  of injected classes into `import type` erases the decorator metadata that
  Adonis DI uses.
