# Spec: Feed API load-test targets

Status: **approved** (2026-11-10)

## Objective

Break It needs realistic APIs to point load tests at. Today the only target is
`hashicorp/http-echo`, which answers `ok` and does no work, so a test says
nothing about how a real service behaves.

We build one small social-network feed API, **the same contract implemented
four times**: JavaScript, Go, Python and Rust. Running the same test case
against each shows how runtimes compare under identical load: throughput,
latency percentiles, and where each one breaks.

Each implementation runs on Cloud Run, **scaling to zero** when no test is
running, so idle targets cost nothing.

Success looks like: a user creates one test case per target with the same
steps and load profile, runs them, and the four reports differ only because
the implementations differ.

### Fairness rules

The comparison is only meaningful if the four do the same work:

- Same HTTP contract (`openapi.yaml`), byte-for-byte compatible JSON fields.
- Same deterministic seed data, generated from formulas (no RNG, no files).
- Same feed algorithm and the same caps.
- Same Cloud Run size: 1 vCPU, 512 MiB, `max-instances=1`.
- One OS process per instance; concurrency comes from the runtime (event loop,
  goroutines, async workers, Tokio), not from extra processes.

## Contract

All bodies are JSON. Errors: `{"error": {"code": "...", "message": "..."}}`.

| Method | Path | Success | Errors |
|---|---|---|---|
| GET | `/health` | `200 {"status":"ok","impl":"node"}` (`node`, `go`, `python`, `rust`) | — |
| GET | `/users/{id}` | `200 {"id","name","followingCount"}` | `404 NOT_FOUND` |
| GET | `/feed?userId={id}&limit={n}&before={postId}` | `200 {"posts":[Post],"nextBefore":postId\|null}` | `400 INVALID_REQUEST`, `404 NOT_FOUND` (user) |
| GET | `/posts/{id}` | `200 Post` | `404 NOT_FOUND` |
| POST | `/posts` body `{"authorId","text"}` | `201 Post` | `400 INVALID_REQUEST`, `404 NOT_FOUND` (author) |
| POST | `/posts/{id}/likes` body `{"userId"}` | `200 {"postId","likes"}` | `400 INVALID_REQUEST`, `404 NOT_FOUND` |

`Post` = `{"id","authorId","authorName","text","likes","createdAt"}`, with
`createdAt` as ISO 8601 UTC with millisecond precision
(`2026-01-01T00:01:00.000Z`).

Validation:

- `id`, `userId`, `authorId`, `before`: positive integers.
- `limit`: integer 1–100, default 20.
- `text`: string, 1–280 Unicode code points after trimming surrounding
  whitespace; the trimmed text is what gets stored.
- Any other shape, including a body that is not valid JSON →
  `400 INVALID_REQUEST` in the error format above, never the framework's own
  error body.

Every request is answerable from a **static** test-case step, because steps
cannot carry values from one response into the next: the seed gives fixed,
known IDs to target (`GET /feed?userId=42`, `POST /posts/7/likes`).

## Seed data

Generated at startup, identical in every implementation:

- **Users**: IDs 1–1000, `name = "user{id}"`.
- **Follows**: user `u` follows `((u - 1 + 37k) mod 1000) + 1` for
  `k = 1..50`, so 50 distinct users, never themselves (37 is coprime with
  1000).
- **Posts**: IDs 1–10000. Post `p` has `authorId = ((p - 1) mod 1000) + 1`,
  `text = "Post {p} by user{authorId}"`, `likes = p mod 50`, and
  `createdAt = 2026-01-01T00:00:00.000Z + p minutes`. Each user authors
  exactly 10 seed posts.

## Behaviour

- **Feed** for user `u`: the posts of the 50 users `u` follows, newest first,
  ordered by `(createdAt desc, id desc)`. With `before`, only posts with
  `id < before`. Algorithm: take up to `limit` of the newest qualifying posts
  from each followed author's list, merge, sort, keep `limit`. `nextBefore`
  is the last returned post's ID when exactly `limit` posts were returned,
  otherwise `null`.
- **Create post**: IDs continue from 10001. `createdAt` is the server's current
  time. The post goes to the front of its author's list.
- **Memory cap**: each author keeps at most 100 posts. Creating the 101st
  evicts that author's oldest post, from both the author's list and the
  ID lookup. A sustained write test therefore cannot exhaust 512 MiB: at most
  100,000 posts exist.
- **Like**: increments the post's counter and returns the new count. It is not
  deduplicated per user, because a static step always sends the same
  `userId`.
- **State** is per instance and resets on every cold start. Writes are safe
  under concurrent requests (a mutex or lock where the runtime is
  multi-threaded).

## Tech Stack

| Impl | Runtime | Framework | Server |
|---|---|---|---|
| `node/` | Node 24 | Fastify 5 | built-in |
| `go/` | Go 1.26 | `net/http` with the 1.22+ method/path router | built-in |
| `python/` | Python 3.13 | FastAPI | Uvicorn, 1 worker |
| `rust/` | Rust stable | Axum | Tokio multi-thread |

Each listens on `$PORT` (Cloud Run sets it; default 8080) and ships a
multi-stage Dockerfile producing a small `linux/amd64` image.

## Commands

```bash
# Run one implementation locally (Docker; no local Rust/Python toolchain needed)
docker build -t feed-go targets/feed-api/go && docker run --rm -p 8082:8080 feed-go

# Contract suite against any running implementation (Node 24, no dependencies)
FEED_BASE_URL=http://localhost:8082 node --test targets/feed-api/contract/feed.contract.test.mjs

# All four, built and checked in one go
./targets/feed-api/check-all.sh

# Local stack for kind runners (ports 8081 node, 8082 go, 8083 python, 8084 rust)
docker compose --profile targets up -d

# Build, push and deploy all four to Cloud Run
./targets/feed-api/deploy-cloud-run.sh
```

## Project Structure

```text
targets/feed-api/
  SPEC.md                 this document
  openapi.yaml            the contract
  contract/               black-box test suite, run against every impl
  check-all.sh            build each image, run it, run the contract suite
  deploy-cloud-run.sh     build, push and deploy the four services
  node/   go/   python/   rust/
```

The targets are deliberately **outside** the npm workspaces and Turbo
pipeline: they are subjects of tests, not part of Break It, and must not pull
the monorepo's tooling or dependencies. Biome ignores `targets/**`.

## Code Style

Idiomatic per language, mirroring one another in structure: `seed`, `store`
(state, feed, create, like) and `http` (routes, validation, error mapping).
The store is plain code without framework imports, so the four can be read
side by side. Example of the shared shape, in Go:

```go
// Feed returns the newest posts by the users userID follows.
func (s *Store) Feed(userID, limit, before int) ([]Post, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	// ...per-author take, merge, sort by (CreatedAt desc, ID desc), cut to limit
}
```

## Testing Strategy

- **Contract suite** (`contract/`, `node:test` + `fetch`): one suite asserting
  every row of the contract table, the seed formulas (sample users, follows,
  posts), feed ordering and pagination, the 100-post cap and validation errors.
  It runs against all four implementations; passing it is the definition of
  "same behaviour".
- **Per-language tests**: only where logic is easier to pin down below HTTP
  (the feed merge), using each language's standard runner (`node:test`,
  `go test`, `pytest`, `cargo test`).
- **Smoke on Cloud Run**: after deploy, `GET /health` on each URL, then one
  Break It test case per target that completes with a report.

## Integration with Break It

- Deploy step in `docs/pt-BR/05-operations/deploy-gcp.md` (step 9) replaces
  `http-echo` with the four services: `--cpu=1 --memory=512Mi
  --min-instances=0 --max-instances=1 --concurrency=1000`. The high
  concurrency limit keeps Cloud Run's request admission from becoming the
  bottleneck before the app does.
- `TARGET_ALLOWED_HOSTS` lists the four `*.run.app` hosts.
- Docker Compose gets the four under a `targets` profile, with
  `cpus: 1` / `memory: 512M` to mirror Cloud Run, reachable by kind runners
  through the gateway like `load-target`.
- The ops guide documents suggested test cases: read-heavy
  (`GET /feed?userId=42`), write-heavy (`POST /posts`), mixed.

## Boundaries

- **Always**: keep the four behaviourally identical (the contract suite is the
  gate); keep `openapi.yaml` and this spec in sync with the code; pin base
  images and dependency versions.
- **Ask first**: adding persistence or any external service; changing the
  sizing or caps; adding a fifth implementation; letting Break It's code
  depend on anything in `targets/`.
- **Never**: share state between instances; run the targets inside the GKE
  cluster; add auth, which none of the scenarios need.

## Success Criteria

1. The contract suite passes against all four images built from a clean
   checkout (`check-all.sh` exits 0).
2. Each image is `linux/amd64`, starts in under 2 s locally, and stays under
   512 MiB after a 5-minute write-heavy test.
3. The four services are deployed on Cloud Run with `min-instances=0`, and
   each scales to zero after the idle period.
4. A Break It test case against each Cloud Run URL completes and produces a
   report; the same test case against `http://172.18.0.1:808x` works with the
   local stack.

## Decisions

1. **Cold starts** are part of what a scale-to-zero target is. Suggested test
   profiles start with a warm-up ramp so the measured plateau runs on a warm
   instance; `min-instances` stays 0.
2. **Service names**: `feed-node`, `feed-go`, `feed-python`, `feed-rust`.

## Tasks

- [x] Contract: `openapi.yaml` and the contract suite.
  Verify: the suite runs and fails cleanly with no server.
- [x] Go implementation. Verify: `go test ./...` and the contract suite.
- [x] Node implementation. Verify: `node --test` and the contract suite.
- [x] Python implementation. Verify: `pytest` in Docker and the contract suite.
- [x] Rust implementation. Verify: `cargo test` in Docker and the contract
  suite.
- [x] `check-all.sh`, Biome ignore, Compose `targets` profile.
  Verify: `check-all.sh` exits 0; a kind runner reaches `172.18.0.1:808x`.
- [x] `deploy-cloud-run.sh` and docs (deploy guide step 9, allowlist,
  suggested test cases). Verify: script dry-run prints the four deploys.
