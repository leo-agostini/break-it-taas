# ADR-005: kind instead of k3d for the local cluster

## Status
Accepted — partially superseded by
[ADR-006](ADR-006-compose-first-local-environment.md), which took the application out of the
cluster. The choice of kind over k3d remains valid; the Ingress controller
described below was removed along with the application manifests.

## Context

The local lab used k3d (k3s inside Docker). k3s is a trimmed-down
distribution: it swaps etcd for SQLite, removes in-tree cloud providers and alpha
features, and already embeds Traefik, a simulated load balancer, and local-path storage.

That makes k3d fast to bring up, but its behavior diverges from upstream
Kubernetes precisely at the points Break It TaaS exercises: scheduling of
runner Jobs, Ingress, and admission. A Job that schedules on k3d is not strong
evidence that it will schedule on a managed cluster.

kind runs upstream Kubernetes via kubeadm — the same components as a managed
cluster — and it is what the Kubernetes project itself uses for conformance
tests.

## Decision

Adopt kind as the default local cluster, with the fixed name `taas-dev` and context
`kind-taas-dev`, created by `ops/kind/bootstrap-workload.sh` (`make cluster-up`).

Direct consequences of the switch:

- kind does **not** embed an Ingress controller or a load balancer. That required
  installing ingress-nginx during bootstrap while the API ran in the cluster; with
  ADR-006 nothing is served from the cluster to the host any more and the
  installation was removed.
- Local images enter the cluster with `kind load docker-image`, not
  `k3d image import`.
- The runner callback address changes: kind creates its own Docker network
  (`kind`, usually `172.18.0.0/16`), so the default bridge gateway
  (`172.17.0.1`) no longer applies. Use `ops/kind/probe-callback.sh` to validate.
- The Rancher lab was removed: it depended on importing k3d clusters.

## Tradeoffs

### Pros
- Fidelity to upstream Kubernetes: what schedules locally schedules on a managed
  cluster, including `runtimeClassName` and `nodeSelector`.
- The same Job template for local and managed, swapping only environment
  configuration (`RUNNER_RUNTIME_CLASS`, `RUNNER_NODE_SELECTOR`).
- An explicit, verified kubectl context instead of the ambient current-context.

### Cons
- Slower bootstrap with more steps: Ingress is no longer automatic.
- k3d is still faster for day-to-day iteration; anyone who does not need
  scheduling fidelity loses a little speed.
- **NetworkPolicy is not enforced locally.** kind's default CNI (kindnetd)
  accepts `NetworkPolicy` objects but does not enforce them. Network isolation cannot
  be validated on this cluster; doing so would require swapping the CNI for Calico
  (`disableDefaultCNI: true`), which was not done because there is currently no
  `NetworkPolicy` in the repository.

## References

- kind — Ingress ([kind.sigs.k8s.io/docs/user/ingress](https://kind.sigs.k8s.io/docs/user/ingress/))
- kind — Loading an Image Into Your Cluster
- k3s — What's the difference between k3s and Kubernetes
