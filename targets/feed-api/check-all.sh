#!/usr/bin/env bash
# Builds every feed-API implementation for linux/amd64 (what Cloud Run runs),
# runs its unit tests, starts it, and runs the shared contract suite against
# it. Exits non-zero if any implementation fails.
#
#   ./targets/feed-api/check-all.sh            # all four
#   ./targets/feed-api/check-all.sh go rust    # a subset
#
# Needs Docker and Node 24. No local Go, Python or Rust toolchain.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLATFORM="${PLATFORM:-linux/amd64}"
IMPLS=("$@")
[[ ${#IMPLS[@]} -eq 0 ]] && IMPLS=(node go python rust)

port_of() {
  case "$1" in
    node) echo 18081 ;; go) echo 18082 ;; python) echo 18083 ;; rust) echo 18084 ;;
    *) echo "unknown implementation: $1" >&2; exit 2 ;;
  esac
}

started=()
cleanup() {
  for name in "${started[@]}"; do docker rm -f "$name" >/dev/null 2>&1 || true; done
}
trap cleanup EXIT

failed=()
for impl in "${IMPLS[@]}"; do
  port="$(port_of "$impl")"
  name="feed-${impl}-check"
  echo "── ${impl} ────────────────────────────────────────────"

  if ! docker build --quiet --platform "$PLATFORM" --target test \
      -t "feed-${impl}:test" "$ROOT/$impl" >/dev/null; then
    echo "✖ ${impl}: unit tests failed (rerun: docker build --target test $ROOT/$impl)"
    failed+=("$impl"); continue
  fi
  echo "✔ unit tests"

  docker build --quiet --platform "$PLATFORM" -t "feed-${impl}:local" "$ROOT/$impl" >/dev/null
  docker rm -f "$name" >/dev/null 2>&1 || true
  started+=("$name")
  docker run -d --rm --platform "$PLATFORM" --name "$name" \
    --cpus 1 --memory 512m -p "${port}:8080" "feed-${impl}:local" >/dev/null

  start=$(date +%s)
  until curl -fsS "http://localhost:${port}/health" >/dev/null 2>&1; do
    if (( $(date +%s) - start > 60 )); then
      echo "✖ ${impl}: not healthy after 60s"; docker logs "$name" | tail -20
      failed+=("$impl"); continue 2
    fi
    sleep 0.2
  done
  echo "✔ healthy after $(( $(date +%s) - start ))s (emulated amd64 on Apple Silicon is slower)"

  if FEED_BASE_URL="http://localhost:${port}" \
      node --test "$ROOT/contract/feed.contract.test.mjs" >"/tmp/feed-contract-${impl}.txt" 2>&1; then
    echo "✔ contract: $(grep -E '^ℹ pass' "/tmp/feed-contract-${impl}.txt")"
  else
    echo "✖ ${impl}: contract failed, see /tmp/feed-contract-${impl}.txt"
    grep -E '✖' "/tmp/feed-contract-${impl}.txt" | head -10
    failed+=("$impl")
  fi
  docker rm -f "$name" >/dev/null 2>&1 || true
done

echo
if (( ${#failed[@]} )); then
  echo "FAILED: ${failed[*]}"; exit 1
fi
echo "All passed: ${IMPLS[*]}"
