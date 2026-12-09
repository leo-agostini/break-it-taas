# Scripts Reference

Every `ops/` script and every workspace npm script, with when to run it and
what it needs. Setup instructions live in
[`local-environment.md`](local-environment.md).

## Ops Scripts

| Script | Purpose | When to run | Important prerequisites |
| --- | --- | --- | --- |
| `ops/dev-up.sh` | Starts the cluster, builds/loads the runner image, brings up the Compose stack, and runs the outbox worker in the foreground. | The normal way to start working (`make up`). | Docker, kind, kubectl, Node 24. Set `SKIP_WORKER=1` to skip the worker, `OBSERVABILITY=1` to add the observability stack (`make up-obs`). |
| `ops/observability/write-kubeconfig.sh` | Applies the read-only `telemetry-reader` ServiceAccount and writes its kubeconfig to `ops/observability/.kube/` for Alloy and kube-state-metrics. | Called by `dev-up.sh` with `OBSERVABILITY=1`; rerun after recreating the cluster. | Cluster running. |
| `ops/dev-down.sh` | Stops the Compose stack. `--cluster` also deletes the cluster, `--volumes` also drops the database volume. | Teardown (`make down` / `make down-all`). | Docker. |
| `ops/smoke-test.sh` | End-to-end check: submits a test run and asserts a result reaches PostgreSQL. | After `dev-up.sh`, for one pass/fail signal. | The full stack running, worker included. |
| `ops/lib.sh` | Shared defaults and helpers, including the kind host-gateway lookup. | Sourced by the other ops scripts. | Set `WORKLOAD_CONTEXT`, `WORKLOAD_CLUSTER_NAME`, or `APP_NAMESPACE` to override defaults. |
| `ops/kind/bootstrap-workload.sh` | Creates the kind cluster. Idempotent. | Called by `dev-up.sh`; run directly via `make cluster-up`. | Docker, kind, kubectl. |
| `ops/kind/delete-workload.sh` | Deletes the kind cluster. No-op if absent. | Teardown (`make cluster-down`). | kind. |
| `ops/kind/probe-callback.sh` | Probes a host address from inside a cluster pod. | When runner callbacks are not arriving. | Cluster running; defaults to the kind network gateway. |
| `ops/k8s/setup-cluster-base.sh` | Applies the `app` and `tests` namespaces and default resource limits. | Called by `dev-up.sh`. | Cluster context must exist. |
| `ops/k6-runner/*` | k6 runner image, entrypoint, and generated k6 script used by the runner Jobs. | Built by `dev-up.sh`. | Runner callbacks require `RUNNER_SHARED_SECRET` and a reachable `RUNNER_CALLBACK_BASE_URL`. |

## Package Scripts

Root `package.json`:

Root ops scripts load `.env` through `ops/run-with-env.sh`. Backend integration scripts load `backend/.env` for hybrid mode and `backend/.env.cluster` for full-cluster mode.

| Script | Purpose | When to run | Important prerequisites |
| --- | --- | --- | --- |
| `npm run dev` | Runs workspace dev scripts through Turbo. | Local development for both apps. | Start the worker separately for dispatch flows. |
| `npm run api` | Runs the backend API in watch mode. | When you want the API from source instead of the Compose image. | Backend env vars and reachable database. |
| `npm run worker` | Runs the backend worker in watch mode. | Worker development. | Backend env vars, reachable database, and kube access for runner jobs. |
| `npm run dev:up` | Starts everything and runs the worker in the foreground. Same as `make up`. | The normal way to start working. | Docker, kind, kubectl, Node 24. |
| `npm run dev:down` | Stops the Compose stack. Same as `make down`. | Teardown. | Docker. |
| `npm run smoke` | End-to-end smoke test. | After `dev:up`, for one pass/fail signal. | Full stack running, worker included. |
| `npm run test:integration` | Runs the end-to-end integration suite. | Same prerequisites as the smoke test. | Full stack running, worker included. |
| `npm run build` | Builds all workspaces through Turbo. | Release or CI validation. | Workspace dependencies installed. |
| `npm run lint` | Lints all workspaces through Turbo. | Local or CI quality gate. | Workspace dependencies installed. |
| `npm run format` | Formats all workspaces through Turbo. | Before committing formatting-only fixes. | Writes files. |
| `npm run typecheck` | Typechecks all workspaces through Turbo. | Local or CI quality gate. | Workspace dependencies installed. |
| `npm run commitlint` | Checks the latest commit message. | Commit/CI validation. | Requires a previous commit to compare from `HEAD~1`. |
| `npm run prepare` | Installs Husky hooks. | Usually run by npm lifecycle. | Git checkout with Husky installed. |

Backend `backend/package.json`:

| Script | Purpose | When to run | Important prerequisites |
| --- | --- | --- | --- |
| `npm --workspace backend run dev` | Starts the API with `node ace serve --hmr`. | Local API development. | Required backend env vars. |
| `npm --workspace backend run worker:dev` | Starts the outbox worker (`node ace outbox:work`). | Worker development; this is what `dev-up.sh` runs. | Required backend env vars and kube access for runner jobs. |
| `npm --workspace backend run test` | Runs the `unit` and `functional` Japa suites. Never needs a cluster. | Backend validation. | Compose PostgreSQL up (functional tests use the `app_test` database). |
| `npm --workspace backend run test:unit` | Runs only the `unit` suite (domain and runner adapter). | Fast feedback. | None. |
| `npm --workspace backend run test:integration` | Runs the end-to-end integration suite against the running stack. | Full validation. | Compose stack up, worker running, cluster reachable. |
| `npm --workspace backend run build` | Compiles to `build/` with `node ace build`. | Release or CI validation. | Dependencies installed. |
| `npm --workspace backend run start` | Runs the built API from `build/`. | Production-style local API run. | Run `build` first. |
| `npm --workspace backend run worker:start` | Runs the built worker from `build/`. | Production-style local worker run. | Run `build` first. |
| `npm --workspace backend run migrate:latest` | Applies pending Lucid migrations (`node ace migration:run`). | Before using a fresh or changed database. | Correct `DATABASE_URL`. |
| `npm --workspace backend run migrate:rollback` | Rolls back the latest migration batch. | Local schema rollback. | Correct `DATABASE_URL`; use carefully. |
| `npm --workspace backend run lint` | Runs Biome checks for backend. | Backend quality gate. | Dependencies installed. |
| `npm --workspace backend run format` | Formats backend files. | Formatting fixes. | Writes files. |
| `npm --workspace backend run typecheck` | Typechecks backend without emitting files. | Backend quality gate. | Dependencies installed. |

Frontend `frontend/package.json`:

| Script | Purpose | When to run | Important prerequisites |
| --- | --- | --- | --- |
| `npm --workspace frontend run dev` | Starts React Router dev server. | Frontend development. | Configure API env/proxy for the target backend. |
| `npm --workspace frontend run build` | Builds the frontend. | Release or CI validation. | Dependencies installed. |
| `npm --workspace frontend run start` | Serves the built frontend on `0.0.0.0:3000`. | Production-style local run. | Run `build` first. |
| `npm --workspace frontend run lint` | Runs Biome checks for frontend. | Frontend quality gate. | Dependencies installed. |
| `npm --workspace frontend run format` | Formats frontend files. | Formatting fixes. | Writes files. |
| `npm --workspace frontend run typecheck` | Generates React Router types and runs TypeScript. | Frontend quality gate. | Dependencies installed. |

