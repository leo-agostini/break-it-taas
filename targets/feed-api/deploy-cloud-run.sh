#!/usr/bin/env bash
# Builds the four feed-API images for linux/amd64, pushes them to Artifact
# Registry and deploys them as Cloud Run services that scale to zero.
#
#   PROJECT_ID=my-project ./targets/feed-api/deploy-cloud-run.sh
#   DRY_RUN=1 PROJECT_ID=my-project ./targets/feed-api/deploy-cloud-run.sh
#   PROJECT_ID=my-project ./targets/feed-api/deploy-cloud-run.sh go rust
#
# Sizing is identical for all four (SPEC.md, "Fairness rules"): 1 vCPU,
# 512 MiB, min 0 / max 1 instance. --concurrency=1000 (Cloud Run's maximum)
# keeps request admission from becoming the bottleneck before the app does.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${PROJECT_ID:?set PROJECT_ID (gcloud config get-value project)}"
REGION="${REGION:-us-central1}"
AR="${AR:-${REGION}-docker.pkg.dev/${PROJECT_ID}/breakit}"
TAG="${TAG:-$(git -C "$ROOT" rev-parse --short HEAD)}"
IMPLS=("$@")
[[ ${#IMPLS[@]} -eq 0 ]] && IMPLS=(node go python rust)

run() {
  if [[ -n "${DRY_RUN:-}" ]]; then
    printf '+ %s\n' "$*"
  else
    "$@"
  fi
}

if [[ -z "${DRY_RUN:-}" ]]; then
  command -v gcloud >/dev/null || { echo "gcloud is required" >&2; exit 1; }
  command -v docker >/dev/null || { echo "docker is required" >&2; exit 1; }
  PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
else
  PROJECT_NUMBER="${PROJECT_NUMBER:-<project-number>}"
fi

hosts=()
for impl in "${IMPLS[@]}"; do
  [[ -d "$ROOT/$impl" ]] || { echo "unknown implementation: $impl" >&2; exit 2; }
  service="feed-${impl}"
  image="${AR}/${service}:${TAG}"
  echo "── ${service} ──"

  run docker buildx build --platform linux/amd64 -t "$image" --push "$ROOT/$impl"
  run gcloud run deploy "$service" \
    --project="$PROJECT_ID" \
    --region="$REGION" \
    --image="$image" \
    --port=8080 \
    --cpu=1 --memory=512Mi \
    --min-instances=0 --max-instances=1 \
    --concurrency=1000 \
    --allow-unauthenticated \
    --quiet

  hosts+=("${service}-${PROJECT_NUMBER}.${REGION}.run.app")
done

echo
echo "Health checks:"
for host in "${hosts[@]}"; do echo "  curl https://${host}/health"; done
echo
echo "Allow them as load-test targets (API env, see docs/pt-BR/05-operations/deploy-gcp.md step 7):"
(IFS=,; echo "  TARGET_ALLOWED_HOSTS=${hosts[*]}")
