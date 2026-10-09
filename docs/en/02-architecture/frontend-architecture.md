# Frontend Architecture

> This document defines the **target** architecture for the frontend (`frontend/src`), to be followed from now on. Part of what is described here already exists in the code (`features/login`, `features/signup`); the rest (mappers, hooks, containers) is the planned extension of that same structure, not a rewrite.

## Principles

- **Feature-based / vertical slice**: each feature is a self-contained vertical slice under `src/features/<feature>/`, with its own data, state, and presentation layers. There is no global horizontal "services" or "state" layer shared between features.
- **SSR for the first load, SWR for everything after**: React Router 7 runs in SSR mode (`react-router.config.ts` has `ssr: true`, kept on purpose — see the "Authentication and route protection" section). A route's `loader` performs the first data fetch on the server (Node); after hydration, each feature's `hooks/` layer uses SWR, seeded with the `loader` data via `fallbackData`, for client-side revalidation and mutations. No component fetches data directly from `api/` — only through `hooks/`. See "The loader → SWR pattern" below.
- **Dependencies always point downward, never in a cycle**: inside a feature, each layer may only import from the layer immediately below it. A layer never imports from its caller. See the "Dependency rule" section.
- **Feature-specific components live inside the feature.** Only what is genuinely shared by 2+ features moves up to `src/components/` (UI primitives, e.g. `components/ui/*` in the shadcn style).

## Data stack

- **HTTP**: Axios (`src/lib/httpClient.ts`), a shared client instance.
- **Data fetching**: SWR, one hook per read operation. No component calls `api/` directly.
- **Forms**: `react-hook-form` + `zod` (`schemas/`), as already used in `features/login` and `features/signup`.
- **Global client state**: Jotai, for state that must be shared between features or survive navigation (e.g. the authenticated user session, UI preferences). Remote state (data coming from the API) is **not** duplicated into Jotai atoms — the source of truth for remote data is the SWR cache; Jotai holds genuine client state only.

  The atomic model came from Recoil, replaced by Jotai because Recoil reads React internals (`__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED`) that React 19 removed, breaking every server render. The project has been unmaintained since 2023, so no fix is coming.

  Because the application runs with `ssr: true` in a long-lived Node process, Jotai's `<Provider>` in `src/root.tsx` is **mandatory**: without it, atoms fall back to a module-global store shared across concurrent requests, and one user's session would leak into the HTML rendered for another.
- **Local/ephemeral UI state** (open field, active tab, etc.): `useState` inside the container or the presentational component, without promoting it to Jotai.

## Structure of a feature

```
src/features/<feature>/
  types/          # the feature's domain types (what the rest of the feature consumes)
  api/            # raw HTTP calls (axios); remote request/response types (DTOs)
  mappers/        # translation remote DTO -> the feature's domain type
  hooks/          # SWR hooks: call api/ + mappers/, expose data already in domain shape
  containers/     # orchestrate hooks + state (Jotai/local) + handlers; no "dumb" presentational JSX
  components/     # presentational ("dumb") components: receive props, no fetching
  schemas/        # form validation (zod), when the feature has forms
```

Example with the `login` feature (part already exists; mappers/hooks/containers are the extension):

```
features/login/
  types/login.ts            # LoginRequest, LoginResponse (domain) — already exists
  api/login.ts               # login(payload) via axios — already exists, today returns the remote shape directly
  mappers/login-mapper.ts    # toLoginResult(remote: LoginResponseDTO): LoginResult
  hooks/use-login.ts         # hook (mutation via SWR) that calls api + mapper
  containers/login-container.tsx  # uses use-login, decides navigation/toast, injects props into the form
  components/login-form.tsx  # already exists — purely presentational
  components/login-page.tsx  # already exists — visual layout/composition
  schemas/login-schema.ts    # already exists — form validation
```

### The role of each layer

- **`types/`** — domain types, shaped for what the UI needs, independent of the exact format the backend returns.
- **`api/`** — I/O only: calls the backend with Axios and returns the data **in the remote shape** (DTO), with no transformation. Knows nothing about Jotai, SWR, or React.
- **`mappers/`** — pure `remote -> domain` functions. This is the only place a remote DTO is known outside `api/`. If the backend renames a field, the fix stays isolated here.
- **`hooks/`** — use SWR (`useSWR`/`useSWRMutation`) calling `api/` and passing the result through the `mapper` before returning. They expose `{ data, error, isLoading }` already typed as domain. This is the only layer that knows about SWR.
- **`containers/`** — "smart" React components: they consume `hooks/` and, when needed, Jotai atoms/derived selectors; they concentrate event handlers and decisions (navigate, show a toast, open a modal); they pass ready-made data as props to `components/`. They carry no presentational HTML/styling beyond minimal structural composition.
- **`components/`** — presentational components: receive props, render UI, fire callbacks received by prop. They do not fetch, do not import data hooks, and do not know about Jotai.

## Dependency rule

Inside a feature, the import flow is strictly top-down:

```
types  →  api  →  mappers  →  hooks  →  containers  →  components (presentation)
```

- `api/` may import from `types/`, never from `mappers/`, `hooks/`, `containers/`, or `components/`.
- `mappers/` may import from `types/` and `api/` (to type the incoming DTO), never from above.
- `hooks/` may import from `mappers/` and `api/`, never from `containers/`/`components/`.
- `components/` (presentation) **imports no data at all** — only props, the shared `components/ui/*`, and `lib/utils`.

Between app layers (outside the feature):

```
lib/  →  components/ui (shared)  →  features/*  →  routes/
```

- `lib/` (httpClient, utils) depends on nothing from the app — it is the base.
- `components/ui/*` (shared primitives, shadcn style) may depend on `lib/`, never on `features/*`.
- `features/*` may depend on `lib/` and `components/ui/*`, never the other way around.
- `routes/` imports the features' `containers/` and assembles the page; features never import from `routes/`.
- **A feature never imports from another feature directly.** If two features need to share something, that something moves up to `lib/` or `components/ui/`, and never becomes a cross import `features/a` → `features/b`.

This rule exists to prevent circular dependencies: because every arrow points in a single direction, it is structurally impossible to have a cycle between `lib/`, `components/ui/`, `features/*`, and `routes/`, and the same holds for the layers inside a feature.

## The loader → SWR pattern

When a route needs real data (not just an authentication guard), the `loader` fetches it on the server and the feature's hook rehydrates that data on the client without re-fetching on hydration:

```ts
// routes/test-cases.tsx
export async function loader({ request }: { request: Request }) {
  await requireServerAuth(request);
  const testCases = await fetchTestCasesServerSide(request); // via createServerPrivateHttpClient + mapper
  return { testCases };
}

export default function TestCasesRoute({ loaderData }: Route.ComponentProps) {
  return <TestCasesContainer initialData={loaderData.testCases} />;
}
```

```ts
// features/test-cases/hooks/use-test-cases.ts
export function useTestCases(initialData?: TestCase[]) {
  return useSWR('test-cases', fetchTestCases, { fallbackData: initialData });
}
```

This avoids the loading "flash" on the first render (the HTML already arrives with the data) and keeps SWR as the single source of revalidation/mutation from then on.

## Authentication and route protection

The backend and the frontend are published on independent public domains (there is no single hostname shared through an ingress). The session stays based on `httpOnly` cookies (`access_token`/`refresh_token`), without the frontend needing to implement its own token refresh/proxy logic — the full decision and the accepted tradeoff are in [ADR-004](../03-decisions/ADR-004-cross-domain-httponly-cookie-auth.md).

In practice:

- `src/lib/httpClient.ts` already sets `withCredentials: true` on every axios instance (client and server) — that is all a cross-domain call with a cookie needs on the frontend side.
- `src/lib/server-auth.ts` exposes `requireServerAuth(request)` and `redirectIfAuthenticated(request)` — the **server-side middleware** for route protection. Each forwards the `Cookie` header received from the browser to the backend through a Node-to-Node call (`createServerPrivateHttpClient`/`createServerPublicHttpClient`/`createServerCheckHttpClient`), which is subject to no CORS/SameSite restriction — those rules exist only for calls made by the browser.
- Every protected route calls `requireServerAuth` in its `loader`, as in `routes/home.tsx`; every anonymous-only route (`login`, `signup`) calls `redirectIfAuthenticated`. That `loader` runs again on every navigation — including client-side navigation, which React Router SSR resolves by making a request to the server — so protection is not a one-time check on the first load.
- New protected routes follow the same pattern: call `requireServerAuth` (or a variant that also validates role/permission, should that become necessary) at the start of the `loader`, before fetching any data.

## Conventions

- File names in `kebab-case`, as is already the repository standard (`login-form.tsx`, `login-schema.ts`).
- One file per hook/mapper/container — avoid a "barrel" `index.ts` that re-exports everything from a feature; import directly from the final file.
- Every new feature starts with at least `types/`, `api/`, `hooks/`, `components/`; `mappers/`, `containers/`, `schemas/` are added when the feature actually needs them (a read-only screen with no transformation may not need `mappers/`).
