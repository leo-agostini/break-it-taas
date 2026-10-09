# ADR-006: Local environment via Docker Compose, cluster for Jobs only

## Status
Accepted

## Context

The local environment required deploying the entire application into the cluster: API, worker,
database, frontend, and load target, with Ingress, RBAC, Secrets, and manifests
of their own. That called for two execution modes (`hybrid` and `full cluster`), an
Ingress controller installed solely to expose the API to the host, and a
`build → load → apply → rollout` cycle on every code change.

None of that is required by the product. The only part that needs Kubernetes is the
dispatch of runner Jobs: `KubernetesTestRunQueue` creates `batch/v1` objects, and
there is no alternative queue implementation. Everything else runs just as well
in ordinary containers.

## Decision

The local cluster runs **runner Jobs only**. Everything else moves out of it:

- **Docker Compose** — API, frontend, PostgreSQL, and the load target (the API under
  test).
- **Host** — the outbox worker, because it dispatches Jobs and needs the kubeconfig.
- **kind** — the k6 runner Jobs, and nothing else.

`ops/dev-up.sh` is the single entry point: it creates the cluster if needed,
builds and loads the runner image, brings up Compose, waits for the API to respond, and
then runs the worker in the foreground.

Direct consequences:

- No Ingress: nothing is served from the cluster to the host, so the
  ingress-nginx controller and the `extraPortMappings` were removed.
- No application manifests: the backend's `Deployment`/`Service`/`Ingress`, the
  worker's `Deployment`, the worker's RBAC, and the application ConfigMap and Secret were
  deleted. Only namespaces and default limits remain.
- Runner pods reach the host through the `kind` network gateway (usually
  `172.18.0.1`), both for the callback and for the load target.
- A single execution mode, and therefore a single integration-test command.

## Tradeoffs

### Pros
- One command brings everything up; the code-change cycle no longer requires
  `build → load → apply → rollout`.
- Far less operational surface: `ops/` dropped from 26 to 15 files.
- The worker runs on the host, where attaching a debugger is trivial.

### Cons
- It is no longer possible to validate the application running inside the cluster locally.
  Deployment manifests become the responsibility of the separate
  infrastructure component, and divergences only show up there.
- Traffic from the runner to the load target crosses the Docker gateway instead
  of being pod-to-pod. That adds a NAT hop to the measured path: local
  latency and throughput numbers are good for spotting gross regressions, not for
  absolute measurement.
- Checking target saturation moved from `kubectl top pod` to
  `docker stats`, which samples at a coarser granularity.

## References

- [ADR-005](ADR-005-kind-over-k3d-for-local-cluster.md) — kind instead of k3d for the local cluster
