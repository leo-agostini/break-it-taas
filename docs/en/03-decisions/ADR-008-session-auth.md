# ADR-008: AdonisJS session authentication (replaces ADR-004)

## Status
Accepted — replaces [ADR-004](ADR-004-cross-domain-httponly-cookie-auth.md).
The production cookie attributes (`SameSite=None`, independent domains) are
replaced by [ADR-010](ADR-010-gcp-deployment-topology.md); the session mechanism
still holds.

## Date
2026-10-24

## Context

With the backend's migration to AdonisJS (ADR-007), the custom authentication —
an access JWT (15 min) and a refresh JWT (7 days) in `httpOnly` cookies, signed
and verified by `JwtAuthService`, plus an `/auth/refresh` endpoint and a retry
interceptor in the frontend — became code that the framework already solves with
`@adonisjs/auth` + `@adonisjs/session`.

ADR-004 remains relevant on one point: the frontend and backend are published on
independent public domains, so the authentication cookie must be sent cross-site
by the browser.

## Decision

- Use the **session guard** from `@adonisjs/auth` (`config/auth.ts`) with the
  **cookie store** from `@adonisjs/session` (`config/session.ts`). The
  `breakit-session` cookie holds the session id, and a second cookie, encrypted
  with `APP_KEY`, holds the session data. There is no session state in the
  database.
- `POST /api/login` calls `auth.use('web').login(user)` (regenerates the session
  id, preventing fixation); `POST /api/auth/logout` ends the session;
  `GET /api/auth/check` requires a valid session. **`POST /api/auth/refresh` was
  removed** — the session is renewed on every authenticated request and expires
  after 7 days without use.
- Protected routes use `middleware.auth()`; controllers convert `auth.user` into
  an `ActorContext` (`#modules/shared/http/actor`) before calling services, which
  know neither HTTP nor the session.
- The `Authorization: Bearer` header is no longer accepted. The only consumer
  besides the browser, the cluster integration test, logs in and resends the
  session cookies.
- Cookie attributes come from the environment, keeping ADR-004's cross-site
  posture:
  - production: `SESSION_SAMESITE=none` (the config forces `Secure` whenever
    `SameSite=None`, a browser requirement);
  - local (same host): `SESSION_SAMESITE=lax`, `SESSION_SECURE=false`.
- CORS through `@adonisjs/cors` with `credentials: true` and `CORS_ORIGIN` as an
  explicit list of origins; `*` only reflects the request origin in local
  development.
- Password hashing via `@adonisjs/hash` with argon2id and **the same
  parameters** as the previous backend, so already-stored hashes remain valid
  (covered by a unit test).
- In the frontend, the refresh interceptor and the loaders' refresh fallback were
  removed: a 401 on `/auth/check` redirects straight to `/login`.

## CSRF protection

`@adonisjs/shield`'s CSRF stays off, as in the previous design: the frontend is
on a different domain and cannot read an `XSRF-TOKEN` cookie from the backend.
The mitigation is the same as before — `CORS_ORIGIN` restricted to the
frontend's real origin and JSON bodies (`Content-Type: application/json` forces
a preflight, which CORS blocks for unauthorized origins). If the frontend starts
sharing a domain with the backend, turning on Shield's CSRF is the next step.

> Update: with the shared domain from [ADR-010](ADR-010-gcp-deployment-topology.md),
> the chosen defense was checking the `Origin` header, not Shield's token (which
> stays off); the reasons are in that ADR.

## Tradeoffs

- **Safari still cannot log in** under this design: it blocks third-party cookies
  by default, exactly as recorded in ADR-004. The mitigation remains a BFF, not a
  workaround for the block.
- Cookie sessions cannot be revoked on the server before they expire (logout
  deletes the cookie in the browser that called it). If centralized revocation
  becomes a requirement, switching the store to `database` or Redis is a
  configuration change.
- Less custom security code to maintain (JWT, cookies, refresh, interceptor), at
  the cost of a contract change with the frontend (the end of `/auth/refresh`).
