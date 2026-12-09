# Local observability

The observability stack is optional and comes up with the environment:

```bash
OBSERVABILITY=1 ./ops/dev-up.sh   # or: make up-obs
```

On top of what `dev-up.sh` already does, the flag:

1. gives Compose read-only access to the kind cluster
   (`ops/observability/write-kubeconfig.sh`);
2. brings up the Compose `observability` profile: Alloy, Prometheus, Loki, Tempo,
   Grafana, kube-state-metrics, and postgres-exporter;
3. turns on the API's OpenTelemetry (`OTEL_SDK_DISABLED=false`);
4. rebuilds the frontend with the Faro collector
   (`VITE_FARO_URL=http://localhost:12347/collect`).

Grafana: <http://localhost:3002> (user and password `admin`/`admin`, or
`GRAFANA_ADMIN_USER`/`GRAFANA_ADMIN_PASSWORD`). The dashboards are in the
**Break It TaaS** folder.

The decision behind this design is in
[ADR-009](../03-decisions/ADR-009-observability-collected-outside-cluster.md).

## Where each piece of data comes from

| Source | How it arrives | Destination |
| --- | --- | --- |
| API: requests, latency, errors | `@adonisjs/otel` → OTLP/HTTP → Alloy | Prometheus (`http_server_request_duration_seconds_*`) |
| API: traces | `@adonisjs/otel` → OTLP/HTTP → Alloy | Tempo |
| Compose container logs | Alloy reads the Docker socket | Loki (`job="docker"`) |
| Container CPU, memory, disk, and network | cAdvisor embedded in Alloy | Prometheus (`container_*{name=~"breakit-.*"}`) |
| PostgreSQL | postgres-exporter | Prometheus (`pg_*`) |
| State of runner Jobs and pods | kube-state-metrics, through the cluster API | Prometheus (`kube_job_*`, `kube_pod_*`) |
| Runner pod CPU, memory, and network | the kubelets' cAdvisor, through the API server proxy | Prometheus (`container_*{namespace="app"}`) |
| Runner pod logs | `loki.source.kubernetes` in Alloy | Loki (`source="kubernetes"`) |
| Browser: exceptions, console, sessions, Web Vitals | Faro → `faro.receiver` in Alloy | Loki (`source="faro"`) |
| Outbox worker: dispatches, cycles, Node runtime | `@adonisjs/otel` → OTLP/HTTP → Alloy | Prometheus (`breakit_outbox_*`, `nodejs_*`, `v8js_*`, `job="breakit-worker"`) |
| Outbox worker: traces | `@adonisjs/otel` → OTLP/HTTP → Alloy | Tempo (`service.name=breakit-worker`) |
| Outbox worker: logs | pino's OTLP transport → Alloy → Loki's OTLP endpoint | Loki (`service_name="breakit-worker"`) |
| Outbox queue (events by status, age of the oldest) | own query in postgres-exporter | Prometheus (`breakit_outbox_events`, `breakit_outbox_oldest_age_seconds`) |

## Dashboards

### Services Overview

- **API traffic:** requests in the last minute, req/s, 5xx in the last minute,
  error rate (5xx), 4xx responses, and p95 latency. It also has series per route,
  per status class, and latency percentiles.
- **Container resources:** CPU, memory (working set), disk (read and write), and
  network of each `breakit-*` container.
- **PostgreSQL:** connections by state, transactions per second, and database
  size.
- **Logs:** volume by level, errors by service, error lines, and all logs. An API
  line with `trace_id` leads straight to the trace in Tempo.

### Test Runners

- **Runner containers:** active and pending now, and succeeded or failed Jobs in
  the selected interval. It includes pods by phase over time and the table of Jobs
  still present in the cluster.
- **Resources:** CPU (with the summed limit), memory, and network per pod. A runner
  stuck at its CPU limit generates less load than configured.
- **Logs:** volume per pod, errors and exceeded k6 thresholds, and the runners'
  full output.

Jobs are deleted 10 minutes after they finish. That is why the success and failure
totals are computed per Job over the interval, not from the current state.

### Frontend

- **Usage and errors:** sessions, page views, exceptions, percentage of sessions
  with an error, console errors, and API errors (5xx or no response).
- **Core Web Vitals (p75):** LCP, INP, CLS, FCP, and TTFB.
- **Trends:** errors, sessions, and Web Vitals over time, top exceptions, pages with
  the most errors, sessions by browser, and most-viewed pages.
- **Logs:** exceptions with stack traces, API errors, console, and all events.

### Outbox Worker

- **Queue and activity:** whether the worker is up, pending events, age of the
  oldest pending one, events parked as `FAILED`, published, and retries in the
  interval. It also has dispatches by result, queue by status, and dispatch
  duration (p50/p95).
- **Process:** event loop utilization (the closest thing to CPU usage in a Node
  process), heap used against the limit, and event loop delay.
- **Logs:** volume by level, errors and warnings (retries and parked events, with
  the event id and type), and all logs. Each line's `trace_id` leads to the
  dispatch span in Tempo.

The queue comes from PostgreSQL, so these panels stay correct with the worker down.
The activity comes from the worker itself.

### Logs Explorer

All log sources (Compose, runners, browser, and worker) with a service filter and
text search.

## Alerts

The Prometheus rules are in `ops/observability/prometheus/rules/breakit.yml`.
`OutboxBacklogAging` uses the age read from the table, and so it also fires with the
worker down. `OutboxEventsFailing` uses the results the worker reports.

## Common problems

- **Empty runner panels:** check that `ops/observability/.kube/config` exists (it
  is generated by `dev-up.sh` with the flag) and that the `discovery.kubernetes` and
  `loki.source.kubernetes` components show as healthy in Alloy's UI, at
  <http://localhost:12345>. Recreating the cluster generates a new token, so run
  `bash ops/observability/write-kubeconfig.sh` and restart Alloy and
  kube-state-metrics.
- **Frontend with no data:** the Faro URL is baked into the build. Rebuild with
  `VITE_FARO_URL=http://localhost:12347/collect docker compose up -d --build frontend`.
- **Worker with no data:** it only exports when it starts with `OBSERVABILITY=1`
  (`dev-up.sh` passes `OTEL_SDK_DISABLED=false` and
  `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`). When running by hand, export
  those two variables before `npm --workspace backend run worker:dev`.
- **Alloy restarting:** the memory limit is 400M. cAdvisor alone already blew past
  the previous 200M.
