# ADR-010: GCP deployment topology and the session cookie on the parent domain

## Status
Proposed — replaces the cross-site cookie posture of
[ADR-008](ADR-008-session-auth.md) (and, by extension, of
[ADR-004](ADR-004-cross-domain-httponly-cookie-auth.md)); complements
[ADR-006](ADR-006-compose-first-local-environment.md) for the cloud environment.

## Date
2026-11-10

## Context

The project needs a published environment for the academic deliverable, at a cost
close to zero. The guide [`05-operations/deploy-gcp.md`](../05-operations/deploy-gcp.md)
describes the steps; this ADR records the decisions behind it.

While planning the deploy, a latent defect in the session design appeared. ADR-004
and ADR-008 assume the frontend and the API on unrelated public domains, with the
`breakit-session` cookie issued without `Domain` (host-only to the API) and
`SameSite=None`. That covers the browser's XHR requests to the API, but **does not
cover the frontend's SSR loaders**:

- The protected routes (`test-cases.$testCaseId.tsx`, `test-cases.new.tsx`) call
  `requireServerAuth` on the frontend's server
  (`frontend/src/lib/server-auth.ts`). That code forwards to the API the `Cookie`
  header the browser sent **to the frontend's host**.
- A host-only API cookie is never sent to the frontend's host. The loader calls
  `/auth/check` with no session, gets a 401, and redirects to `/login`, even though
  the user is logged in.
- Locally the defect does not show up: cookies ignore the port, so `localhost:3000`
  and `localhost:3001` share the cookie.

The defect applies to any deploy with the frontend and the API on different hosts,
including two `*.run.app` URLs: `run.app` is on the Public Suffix List, so two Cloud
Run services never share a cookie.

A second assumption also changes in the cloud: ADR-006 puts the outbox worker on
the host because it needs a kubeconfig to create Jobs in kind. On GCP there is no
equivalent "host".

## Decision

### Topology

| Component | Where it runs |
|---|---|
| k6 runners | GKE **Autopilot**, namespace `app` (billed per pod-second; an empty cluster between runs costs only the fee covered by the free tier) |
| Outbox worker | Deployment in the same cluster, authenticated by the pod's service account (`KubernetesJobClient` already uses `loadFromCluster()` when it detects the in-cluster environment), with RBAC restricted to `create`/`get` on `jobs` |
| API and frontend (SSR) | Cloud Run, scaling to zero |
| PostgreSQL | Cloud SQL `db-f1-micro`, accessed through the Cloud SQL Auth Proxy (socket on Cloud Run, sidecar on the worker) |
| Observability | outside the cluster (Grafana Cloud free tier or Cloud Logging), keeping ADR-009's line |

The cluster keeps running only what needs the Kubernetes API, as in ADR-006 — now
the worker and the runners.

### Session

- The frontend and the API are published as **subdomains of the same parent
  domain**: `app.<domain>` and `api.<domain>` (Cloud Run domain mappings, DNS on
  Cloudflare in "DNS only" mode).
- New variable `SESSION_COOKIE_DOMAIN` (optional in `start/env.ts`). When set, the
  session cookie is issued with `Domain=<domain>` and reaches both hosts. The cookie
  attributes were extracted into `resolveSessionCookie`
  (`backend/app/modules/identity/session_cookie.ts`), covered by a unit test.
- Because the two hosts become *same-site*, production uses
  `SESSION_SAMESITE=lax` and `SESSION_SECURE=true`. `SameSite=None` is no longer
  needed.
- Locally nothing changes: `SESSION_COOKIE_DOMAIN` stays empty and the cookie
  remains host-only.

## Alternatives considered

### Keep independent domains (ADR-004/ADR-008)
- Pros: no domain infrastructure.
- Cons: the SSR loaders never see the session, and Safari blocks the third-party
  cookie.
- Rejected: the frontend simply does not work on the protected routes.

### Single origin with path proxying (`/api` → API)
- Pros: a host-only cookie works, with no `Domain` attribute; no CORS.
- Cons: requires an external Application Load Balancer (~US$ 18/month, more than the
  rest of the environment) or Firebase Hosting, which only forwards to Cloud Run a
  cookie named `__session`.
- Rejected because of the cost and the cookie-name restriction. It remains the
  natural path if the project gains a load balancer for another reason.

### BFF (own session on the frontend's server)
- Pros: compatible with any domain topology.
- Cons: duplicates session logic in the frontend, exactly what ADR-004 wanted to
  avoid.
- Rejected: disproportionate complexity for a problem solved by a cookie attribute.

### Frontend on Cloudflare (Pages or Workers)
- Pros: free hosting.
- Cons: Pages is static and the frontend has SSR loaders; Workers requires swapping
  React Router's adapter and the runtime. On its own, it does not solve the cookie
  either.
- Rejected. Cloudflare stays only as the domain's DNS.

### Worker outside the cluster (Cloud Run with a kubeconfig)
- Pros: a cluster with only runners, as in kind.
- Cons: Cloud Run scales to zero and the worker polls continuously; an
  always-on instance would be needed, and cluster credentials would have to be
  managed outside it.
- Rejected: inside the cluster the worker uses the pod's service account, with no
  kubeconfig or extra secret.

## Consequences

- Login starts working in production on the SSR-loader routes, and in Safari too:
  the limitation accepted in ADR-004 no longer exists.
- The deploy depends on an owned domain (~US$ 10/year). Cloud Run domain mappings
  are in *Preview* and only exist in some regions; `us-central1` is one of them.
- **Every subdomain of `<domain>` receives the session cookie.** No other untrusted
  service (not even the demo target API) should be published under the same parent
  domain.
- The local environment (ADR-006) does not change: worker on the host with a
  kubeconfig, kind cluster with only runners.

## Hardening for the public environment

A public URL turns the service into a load generator for anyone. Together with the
topology, these controls are added:

### Service abuse

- **`TARGET_ALLOWED_HOSTS`**: list of hosts a test may hit (exact host or
  `*.domain`). Checked when creating the test case and on every new run (the list
  may change between the two); outside it, `422`. Pure rule in
  `load_testing/domain/target_allowlist.ts`.
- **Runner NetworkPolicy** (`ops/k8s/gcp/runner-network-policy.yaml`): only DNS and
  public addresses; metadata server, pods, services, and the VPC are blocked. It is
  the barrier that does not depend on DNS — the allowlist checks the name, the
  policy checks the packet. It does not apply to kind, where the target is on a
  private IP.
- **`SIGNUP_ALLOWED_EMAILS`**: invite-only signup (exact email or `@domain`);
  outside it, `403`.
- When empty, both lists restrict nothing, so as not to break the local
  environment. The public deploy must set them (guide, Step 7).

### Brute force

- **Login**: `@adonisjs/limiter` with `penalize`, per email: 5 failures in 15 min
  block that email for 15 min; a correct login resets the count. The key is the
  email, not the IP, because behind Cloud Run the client IP comes from
  `X-Forwarded-For`, which can be forged or shared. Accepted cost: whoever knows
  someone's email can block that person's login for 15 min.
- **Signup**: 10 per minute per client address, against bursts of argon2id hashing.
  Deliberately loose: a whole class may leave through the same IP.
- `database` store (`rate_limits` table), shared across Cloud Run instances; tests
  use `memory`.
- When the limit is exceeded: `429` with code `RATE_LIMITED` and `Retry-After`.

### CSRF and headers

- **`Origin` verification** (`#middleware/origin_check_middleware`), OWASP's "verify
  origin with standard headers" defense: `POST`/`PUT`/`PATCH`/`DELETE` with an
  `Origin` outside `CORS_ORIGIN` get `403` before the body is read. It closes what
  `SameSite=Lax` lets through — a form on a sibling subdomain is *same-site* and
  would carry the cookie; and the bodyparser accepts
  `application/x-www-form-urlencoded`, which does not trigger a CORS preflight.
  Requests without `Origin` pass: they do not come from a page, so they do not carry
  a browser's cookie (runner callback, SSR loaders, `curl`).
- **`@adonisjs/shield` CSRF token off**, even though ADR-008 pointed to it as the next
  step: the token requires the browser to receive it before the first `POST`, and the
  first API call on the login screen runs on the frontend's server — the browser
  would never have the token. The `Origin` check covers the same attack statelessly.
- **Shield headers**: `Strict-Transport-Security` (180 days, `includeSubDomains`),
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and
  `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (the API only
  serves JSON). The frontend is another server and does not yet send headers of its
  own.
