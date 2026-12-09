# ADR-004: httpOnly cookie authentication across independent public domains

## Status
Superseded by [ADR-008](ADR-008-session-auth.md) — the mechanism (JWT + refresh) was replaced by AdonisJS sessions; the cross-site cookie posture and the browser limitations recorded here still hold.

## Context

The backend and the frontend are to be published on fully independent public hostnames (not behind a shared ingress/hostname that unifies the two origins). The backend already issues an `access_token` (15 min) and a `refresh_token` (7 days) as JWTs in `httpOnly` cookies (`backend/src/application/services/jwt-auth.ts`, `backend/src/infra/http/cookies.ts`), and `authenticateRequest` (`backend/src/infra/http/middlewares/authenticator.ts`) already accepts either the cookie or an `Authorization: Bearer` header.

There were two alternatives for handling the break of the "same domain" assumption that this configuration implicitly makes today (`COOKIE_SAMESITE=Lax`, `COOKIE_SECURE=false`, `CORS_ORIGIN=*` reflected by `backend/src/index.ts`):

1. A BFF (Backend-for-Frontend) pattern, in which the frontend's SSR server owns its own session, proxies login/refresh to the backend, and never exposes backend cookies to the browser.
2. Keep the backend's `httpOnly` cookies as they are, adjusting only the cookie attributes and CORS to let the browser send them directly to the backend on cross-site requests.

## Decision

Adopt option 2: direct, cross-site `httpOnly` cookies, with no BFF/token proxy in the frontend.

- `COOKIE_SAMESITE=None` and `COOKIE_SECURE=true` in production (the combination is mandatory — `SameSite=None` is only honored by the browser together with `Secure`).
- `COOKIE_DOMAIN` stays **unset**: frontend and backend are unrelated domains; the `Domain` attribute only helps share a cookie between subdomains of a common parent domain, which is not the case here.
- `CORS_ORIGIN` pinned to the frontend's real origin (never `*`) — mandatory because the browser rejects `Access-Control-Allow-Origin: *` combined with `Access-Control-Allow-Credentials: true`.
- No code change is needed in the backend: `env.ts`, `cookies.ts`, and `authenticator.ts` are already entirely environment-variable driven.
- On the frontend, `src/lib/httpClient.ts` already uses `withCredentials: true` on every instance; `src/lib/server-auth.ts` already forwards the browser's `Cookie` header to the backend through a server-to-server call (not subject to CORS/SameSite). No new refresh/session logic needs to be written in the frontend.

## Tradeoffs

- **Safari has blocked third-party cookies by default since version 13.1 (2020)**, on both desktop and iOS, with no viable silent workaround for a simple fetch/XHR flow like this one. **Login will not work in Safari under this design** — this limitation is accepted deliberately; it is not a bug to be fixed later.
- Firefox uses "Total Cookie Protection" (partitioning by top-level site, not blocking) — since it is always the same frontend calling the same backend, the flow should keep working there.
- Chrome currently still allows third-party cookies by default (it backed away from the full deprecation plan in 2024), but it is an unstable target that may change.
- The rejected alternative (BFF) would have had full compatibility with every browser, at the cost of the frontend needing to implement and maintain its own session/refresh/token-proxy logic. It was discarded because the explicit goal was to keep the backend as the single source of truth for the session, with no duplicated authentication logic in the frontend.
- If Safari support later becomes a requirement, the mitigation is to migrate to the BFF pattern (option 1), not to try to work around the third-party cookie block — no stable workaround exists for that.
