# Testing and Troubleshooting

How to run the unit, quality and end-to-end suites, and how to diagnose the
failures they surface. Cluster-level diagnosis is in
[`kubernetes-basics.md`](kubernetes-basics.md).

## Testing

Backend tests:

```bash
npm --workspace backend run test
```

Backend quality checks:

```bash
npm --workspace backend run lint
npm --workspace backend run typecheck
npm --workspace backend run build
```

Root quality checks:

```bash
npm run lint
npm run typecheck
npm run build
```

End-to-end integration. Start the stack in one terminal:

```bash
./ops/dev-up.sh
```

Then, in another:

```bash
npm run smoke              # preflight checks, then the full flow
npm run test:integration   # the flow on its own
```

The suite drives the real chain: it signs up through the API, creates a test
case, waits for the worker to dispatch a Job, waits for the k6 pod to hit the
load target and POST its signed callback, and asserts a `results` row in
PostgreSQL. The worker must be running or outbox events simply stay `PENDING`.

Troubleshooting:

- `ConnectionRefused localhost:5432`: Compose PostgreSQL is not running. Start it with `docker compose up -d postgres`.
- Runner callback cannot connect: `RUNNER_CALLBACK_BASE_URL` is not reachable from runner pods. Diagnose with `bash ops/kind/probe-callback.sh`. Note that kind's network gateway is usually `172.18.0.1`, not the `172.17.0.1` that k3d used.
- Outbox events stay `PENDING`: the worker is not running. It runs on your host, not in Compose — start it with `./ops/dev-up.sh`, or `npm run worker` on its own.
- A run stays `RUNNING`: the runner job likely completed, but its callback did not reach the API.
- `KUBERNETES_CONTEXT is required` or `not found in kubeconfig`: the worker refuses to guess a cluster. Set `KUBERNETES_CONTEXT=kind-taas-dev` in `backend/.env`, and confirm the cluster exists with `kubectl config get-contexts`.
- `ErrImagePull` on runner pods: the runner image was built but not loaded into kind. Re-run `./ops/dev-up.sh`, which rebuilds and reloads it.
- The k6 run reports connection errors against the target: runner pods reach the load target through the host gateway, not `localhost`. Confirm the target is up with `docker compose ps load-target` and that port 8080 is published.
- Self-signed Kubernetes certificate errors: use the current kubeconfig context and current backend code; the Kubernetes client path is written for the active kubeconfig/in-cluster config.

