# ADR-009: Observability collected from outside the cluster, Faro in the frontend

## Status
Accepted

## Context

The observability stack (Alloy, Prometheus, Loki, Tempo, and Grafana, in the
Compose `observability` profile) already existed, but most dashboards were empty:

- The API emitted no telemetry. The AdonisJS rewrite removed the instrumentation,
  and the `ApiHighErrorRate` rule queried a metric nobody produced.
- Nothing from the kind cluster was collected. There was no kube-state-metrics, no
  reading of the kubelets' cAdvisor, and no pod logs. The runner Job dashboards
  never showed data.
- The frontend had no telemetry at all.

The usual path on Kubernetes is to install an agent inside the cluster (an Alloy
DaemonSet, kube-state-metrics as a Deployment) and push the data out. That goes
against [ADR-006](ADR-006-compose-first-local-environment.md): the cluster runs
**only runner Jobs**.

## Decision

**Cluster: read from outside, through the Kubernetes API.** Alloy and
kube-state-metrics run in Compose, join the `kind` Docker network, and talk to
the API server at `<cluster>-control-plane:6443`. They authenticate with the token
of a read-only ServiceAccount (`telemetry-reader`, in
`ops/k8s/observability/telemetry-reader.yaml`).
`ops/observability/write-kubeconfig.sh` applies the ServiceAccount and exports the
token, the CA, and a kubeconfig to `ops/observability/.kube/`, which git ignores.
From there:

- kube-state-metrics watches Jobs and pods in the `app` namespace, which yields the
  active, pending, success, and failure states;
- Alloy reads each node's cAdvisor through the API server proxy
  (`/api/v1/nodes/<node>/proxy/metrics/cadvisor`) and keeps only the `app`
  namespace's series;
- Alloy follows the runner pods' logs through the API (`loki.source.kubernetes`).

Only RBAC objects enter the cluster. No new process runs there.

**API: `@adonisjs/otel`.** Traces and metrics go over OTLP/HTTP to Alloy, which
sends traces to Tempo and metrics to Prometheus. The stable HTTP semantic
conventions (`http.server.request.duration`) are pinned in
`backend/config/otel.ts`. Logs are not exported over OTLP, because Alloy already
reads the container's stdout. Instead, pino's instrumentation writes
`trace_id`/`span_id` into every line, which lets you go from a log to its trace in
Grafana.

**Outbox worker: the same SDK, started only for `outbox:work`.** The worker runs on
the host, so nobody reads its stdout. It exports traces, metrics, and also logs:

- **Traces:** one span per dispatched event, with the queries and the Kubernetes
  API call as children.
- **Metrics:** the result of each dispatch (`published`, `retried`, `failed`),
  duration, and polling cycles.
- **Logs:** through pino's OTLP transport, with `trace_id` in the record. They reach
  Loki through its native OTLP endpoint, with `service_name="breakit-worker"`.

The SDK is started in `bin/console.ts` by `OtelManager`, without the
import-in-the-middle ESM hook. Any registration of that hook empties the exports of
the TypeScript modules served by ts-exec, and ace stops loading commands.

The queue's size and age do **not** come from the worker. postgres-exporter reads
those numbers directly from the `outbox_events` table
(`ops/observability/postgres-exporter/queries.yaml`). That way the
`OutboxBacklogAging` alert fires precisely when the worker is down.

**Frontend: Grafana Faro.** The `@grafana/faro-react` SDK sends exceptions,
console, sessions, navigations, and Core Web Vitals to Alloy's `faro.receiver`,
which writes everything to Loki. The dashboard computes its numbers with LogQL.
Errors that React Router catches (in the root `ErrorBoundary`) and API calls with
5xx or no response are reported by hand.

**Opt-in.** All of this only turns on with `OBSERVABILITY=1 ./ops/dev-up.sh` (or
`make up-obs`). Without the flag, the API's SDK stays off
(`OTEL_SDK_DISABLED=true`) and the frontend is built without a Faro URL.

## Tradeoffs

### Pros
- ADR-006 still holds: the cluster keeps running only runner Jobs.
- A single collector (Alloy) for everything, with a single versioned configuration.
- The ServiceAccount only reads. The token cannot access Secrets or change
  anything.
- Faro brings sessions, Web Vitals, and navigation ready-made. With the browser
  OpenTelemetry SDK, all of that would have to be built by hand.

### Cons
- Runner logs depend on Alloy running while the pod exists. Pods are deleted 10
  minutes after the Job ends (`ttlSecondsAfterFinished`), and whatever was not read
  by then is lost.
- Counts of succeeded or failed Jobs come from kube-state-metrics, which only sees
  Jobs still present. The dashboard counts per Job over the interval
  (`max_over_time`), and that only works if collection was active while the Job
  existed.
- The worker has no process CPU and memory metrics, only the Node runtime's (event
  loop utilization and V8 heap). It is not a container, so cAdvisor cannot see it.
- The queue is read with postgres-exporter's `--extend.query-path`, which the
  project marks as deprecated, although it still supports it in v0.20.
- Reading cAdvisor through the API server proxy puts load on the API server. That
  is acceptable on a local kind, but in production the kubelets would have to be
  read directly.
- The `<cluster>-control-plane:6443` address is kind-specific. A managed cluster
  would need a different kubeconfig and probably an agent inside the cluster.

## References

- [ADR-006](ADR-006-compose-first-local-environment.md): local environment via
  Docker Compose, cluster only for Jobs
- [`docs/05-operations/observability.md`](../05-operations/observability.md):
  how to turn it on and what each dashboard shows
