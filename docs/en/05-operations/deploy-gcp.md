# Deploying on GCP (GKE Autopilot + Cloud Run)

A step-by-step guide to publishing Break It TaaS on Google Cloud at an academic
cost (~US$ 20–30/month, or US$ 0 within the US$ 300 trial credit).

> Prices quoted are list prices in `us-central1` and change over time — check the
> [GCP calculator](https://cloud.google.com/products/calculator) before creating
> the resources.

## Target architecture

The split is the same as the local environment (ADR-006): the cluster runs **only**
what needs the Kubernetes API; everything else lives in managed services.

```text
                    Cloudflare DNS (app.<domain>, api.<domain>)
                                   │
            ┌──────────────────────┴──────────────────────┐
            ▼                                             ▼
  Cloud Run: breakit-frontend  ── SSR loaders ──▶  Cloud Run: breakit-api
  (React Router, Node)                              (AdonisJS)
                                                        │  ▲
                                         unix socket    │  │ HMAC callback
                                                        ▼  │ (public HTTPS)
                                              Cloud SQL (PostgreSQL 16)
                                                        ▲  │
                                  Cloud SQL Auth Proxy  │  │
  ┌─────────────── GKE Autopilot: breakit ──────────────┼──┼──────────┐
  │  namespace app                                      │  │          │
  │   Deployment outbox-worker ─(creates Jobs)─▶ Job k6-runner ───────┼──▶ target API
  └───────────────────────────────────────────────────────────────────┘    (e.g. Cloud Run
                                                                            feed-go, feed-node…)
```

| Component | Service | Approximate cost/month |
|---|---|---|
| k6 runners | GKE Autopilot (billed per pod-second) | cluster fee covered by the free tier + cents per run |
| Outbox worker | Deployment in the same cluster | ~US$ 10 |
| API + frontend | Cloud Run (scales to zero) | ~US$ 0 |
| PostgreSQL | Cloud SQL `db-f1-micro` | ~US$ 10 |
| Images | Artifact Registry | < US$ 1 |
| Domain | any registrar + free DNS on Cloudflare | ~US$ 10/year |
| Target APIs (`feed-*`) | Cloud Run, scales to zero | ~US$ 0 idle; cents per test |
| Observability | Grafana Cloud free tier (optional) | US$ 0 |

## Where to start

Follow the steps in order — each depends on the previous one:

0. Understand the session-cookie prerequisite — **a blocker if ignored**
1. Account, project, billing, and budget alert
2. Shell variables
3. Domain and DNS
4. Images in Artifact Registry
5. Secrets
6. Cloud SQL
7. Migrations
8. API on Cloud Run
9. Target APIs (the feed API in four languages)
10. Autopilot cluster and outbox worker
11. Frontend on Cloud Run
12. Custom domains
13. End-to-end verification
14. Observability (optional)

---

## Step 0 — Prerequisite: the session cookie's domain

**Without this the deploy does not work**, even if every service comes up. The code
already supports it (`SESSION_COOKIE_DOMAIN`); this step explains why the variable
is mandatory in production. The full decision is in
[ADR-010](../03-decisions/ADR-010-gcp-deployment-topology.md).

The frontend's protected routes (`test-cases.$testCaseId.tsx`,
`test-cases.new.tsx`) run `loader`s on the server that call `requireServerAuth`
(`frontend/src/lib/server-auth.ts`). That loader forwards to the API the `Cookie`
header the browser sent **to the frontend's host**. Without a `Domain` attribute,
the `breakit-session` cookie belongs only to the API's host: the browser never sends
it to the frontend's host, the loader gets a 401 and redirects to `/login` — in a
loop.

Locally this does not show up because cookies ignore the port: `localhost:3000` and
`localhost:3001` are the same host to the cookie.

That is why the frontend and the API are published as subdomains of the same domain
(`app.<domain>` and `api.<domain>`), and the API runs with
`SESSION_COOKIE_DOMAIN=<domain>` (already included in Step 7's `backend.env.yaml`).
With that, the two hosts are *same-site*: `SameSite=Lax` is enough and login also
works on Safari.

> Using only the `*.run.app` URLs does not solve it: `run.app` is on the Public
> Suffix List, so two Cloud Run services never share a cookie.
>
> Every subdomain of `<domain>` receives the session cookie. Do not publish anything
> untrusted under the same domain.

## Step 1 — Account, project, billing, and budget alert

1. Create an account at <https://cloud.google.com> (new accounts get US$ 300 of
   credit for 90 days).
2. Install the [gcloud CLI](https://cloud.google.com/sdk/docs/install) and the GKE
   auth plugin:

   ```bash
   gcloud components install gke-gcloud-auth-plugin
   gcloud auth login
   ```

3. Create the project and link billing:

   ```bash
   gcloud projects create breakit-taas-<unique-suffix>
   gcloud config set project breakit-taas-<unique-suffix>
   gcloud billing accounts list
   gcloud billing projects link breakit-taas-<unique-suffix> --billing-account=<ACCOUNT_ID>
   ```

4. Create a budget alert **before** any resource:

   ```bash
   gcloud billing budgets create \
     --billing-account=<ACCOUNT_ID> \
     --display-name="breakit" \
     --budget-amount=30USD \
     --threshold-rule=percent=0.5 \
     --threshold-rule=percent=0.9 \
     --threshold-rule=percent=1.0
   ```

5. Enable the APIs:

   ```bash
   gcloud services enable \
     run.googleapis.com \
     sqladmin.googleapis.com \
     container.googleapis.com \
     artifactregistry.googleapis.com \
     secretmanager.googleapis.com
   ```

## Step 2 — Shell variables

All the following commands use these variables. Run them in every new terminal.

```bash
export PROJECT_ID=$(gcloud config get-value project)
export PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
export REGION=us-central1             # free tiers, domain mappings, and lowest price
export DOMAIN=yourdomain.com          # a domain you control
export AR="$REGION-docker.pkg.dev/$PROJECT_ID/breakit"
export TAG=$(git rev-parse --short HEAD)
export SQL_INSTANCE=breakit-db
export SQL_CONN="$PROJECT_ID:$REGION:$SQL_INSTANCE"
export RUN_SA="breakit-run@$PROJECT_ID.iam.gserviceaccount.com"
```

`us-central1` is the recommendation: it has the broadest free tier, supports Cloud
Run domain mappings, and is cheaper than `southamerica-east1`. The extra latency
(~150 ms from Brazil) is irrelevant here, because the runners and the target API
sit in the same region.

## Step 3 — Domain and DNS

1. Register a domain (any registrar; Cloudflare itself sells at cost) and point the
   nameservers to Cloudflare (Free plan).
2. Verify ownership of the domain with Google, required for the domain mappings in
   Step 12:

   ```bash
   gcloud domains verify "$DOMAIN"
   ```

   The command opens Search Console, which asks for a `TXT` record. Create it in
   Cloudflare's DNS panel and complete the verification.

The `app` and `api` records are created in Step 12, after the services exist.

## Step 4 — Images in Artifact Registry

```bash
gcloud artifacts repositories create breakit \
  --repository-format=docker --location="$REGION"
gcloud auth configure-docker "$REGION-docker.pkg.dev"
```

> **Mac with Apple Silicon:** always build with `--platform linux/amd64`. An `arm64`
> image comes up on Cloud Run/GKE with `exec format error`.

```bash
# Backend (the same image for the API, migrations, and worker)
docker buildx build --platform linux/amd64 \
  -t "$AR/backend:$TAG" --push ./backend

# k6 runner
docker buildx build --platform linux/amd64 \
  -t "$AR/k6-runner:$TAG" --push ./ops/k6-runner
```

The frontend is left for Step 11: the `VITE_*` variables are baked into the build,
and the image is built once the API's URL is defined.

## Step 5 — Secrets

Generate the secrets once. **The API and the worker need the same values**: the
worker signs the runner configuration with `RUNNER_SHARED_SECRET`, and the API
validates the callback with it (see `02-architecture/hmac-explained.md`).

```bash
export DB_PASSWORD=$(openssl rand -hex 24)   # hex: no URL-encoding needed

printf '%s' "$(openssl rand -base64 32)" | gcloud secrets create breakit-app-key --data-file=-
printf '%s' "$(openssl rand -hex 32)"    | gcloud secrets create breakit-runner-secret --data-file=-
printf '%s' "postgres://breakit:$DB_PASSWORD@/app?host=/cloudsql/$SQL_CONN" \
  | gcloud secrets create breakit-database-url --data-file=-
```

Create the Cloud Run services' service account and give it access to the secrets and
to Cloud SQL:

```bash
gcloud iam service-accounts create breakit-run --display-name="Break It Cloud Run"
for role in roles/secretmanager.secretAccessor roles/cloudsql.client; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:$RUN_SA" --role="$role"
done
```

Keep `DB_PASSWORD` in a password manager; it is used again in Step 10.

## Step 6 — Cloud SQL

```bash
gcloud sql instances create "$SQL_INSTANCE" \
  --database-version=POSTGRES_16 \
  --edition=ENTERPRISE \
  --tier=db-f1-micro \
  --region="$REGION" \
  --storage-type=SSD --storage-size=10

gcloud sql databases create app --instance="$SQL_INSTANCE"
gcloud sql users create breakit --instance="$SQL_INSTANCE" --password="$DB_PASSWORD"
```

`--edition=ENTERPRISE` is mandatory: on PostgreSQL 16 the default is *Enterprise
Plus*, which does not accept `db-f1-micro` and costs far more. Creation takes ~10
min.

No IP needs to be opened: Cloud Run and the worker connect through the Cloud SQL
Auth Proxy, which authenticates via IAM.

## Step 7 — Migrations

Run the migrations as a Cloud Run Job, using the backend image. First create the
variables file shared by the API and the job (`ops/gcp/backend.env.yaml`, no
secrets):

```bash
mkdir -p ops/gcp
cat > ops/gcp/backend.env.yaml <<EOF
NODE_ENV: production
HOST: 0.0.0.0
LOG_LEVEL: info
APP_NAME: breakit-backend
APP_URL: https://api.$DOMAIN
SESSION_DRIVER: cookie
SESSION_SAMESITE: lax
SESSION_SECURE: "true"
SESSION_COOKIE_DOMAIN: $DOMAIN
CORS_ORIGIN: https://app.$DOMAIN
RUNNER_CALLBACK_BASE_URL: https://api.$DOMAIN
KUBERNETES_NAMESPACE: app
OTEL_SDK_DISABLED: "true"
# Abuse controls (ADR-010): only the four target APIs from Step 9, and only
# invited emails. Adjust the email list for your class/panel.
TARGET_ALLOWED_HOSTS: feed-node-$PROJECT_NUMBER.$REGION.run.app,feed-go-$PROJECT_NUMBER.$REGION.run.app,feed-python-$PROJECT_NUMBER.$REGION.run.app,feed-rust-$PROJECT_NUMBER.$REGION.run.app
SIGNUP_ALLOWED_EMAILS: "you@$DOMAIN,@university.edu"
EOF

# Jobs do not receive PORT automatically, but the env schema requires it
{ cat ops/gcp/backend.env.yaml; echo 'PORT: "3001"'; } > ops/gcp/migrate.env.yaml
```

```bash
gcloud run jobs create breakit-migrate \
  --image="$AR/backend:$TAG" \
  --region="$REGION" \
  --service-account="$RUN_SA" \
  --set-cloudsql-instances="$SQL_CONN" \
  --env-vars-file=ops/gcp/migrate.env.yaml \
  --set-secrets=APP_KEY=breakit-app-key:latest,RUNNER_SHARED_SECRET=breakit-runner-secret:latest,DATABASE_URL=breakit-database-url:latest \
  --command=node \
  --args=ace,migration:run,--force

gcloud run jobs execute breakit-migrate --region="$REGION" --wait
```

In future deploys with new migrations: `gcloud run jobs update breakit-migrate
--image="$AR/backend:$TAG" --region="$REGION"` and execute it again.

## Step 8 — API on Cloud Run

```bash
gcloud run deploy breakit-api \
  --image="$AR/backend:$TAG" \
  --region="$REGION" \
  --service-account="$RUN_SA" \
  --add-cloudsql-instances="$SQL_CONN" \
  --port=3001 \
  --env-vars-file=ops/gcp/backend.env.yaml \
  --set-secrets=APP_KEY=breakit-app-key:latest,RUNNER_SHARED_SECRET=breakit-runner-secret:latest,DATABASE_URL=breakit-database-url:latest \
  --cpu=1 --memory=512Mi \
  --min-instances=0 --max-instances=2 \
  --allow-unauthenticated
```

- `PORT` is reserved on Cloud Run: it is injected from `--port`, which is why it is
  not in `backend.env.yaml`.
- `--allow-unauthenticated` is required: the browser and the runners' callbacks call
  the API publicly. The callback's protection is the HMAC.
- Test: `curl "$(gcloud run services describe breakit-api --region=$REGION --format='value(status.url)')/api/health"`.

## Step 9 — Target APIs (the feed API in four languages)

In production the target is the user's API. For the presentation, the repository
ships the same social feed API in JavaScript, Go, Python, and Rust
([`targets/feed-api/`](../../../targets/feed-api/SPEC.md)): the same contract, data,
and size, to compare the languages under the same load.

```bash
PROJECT_ID="$PROJECT_ID" REGION="$REGION" ./targets/feed-api/deploy-cloud-run.sh
# Just to check the commands: DRY_RUN=1 PROJECT_ID=... ./targets/feed-api/deploy-cloud-run.sh
```

The script builds the `linux/amd64` images, pushes them to Artifact Registry, and
creates the services `feed-node`, `feed-go`, `feed-python`, and `feed-rust`, all
with:

- `--cpu=1 --memory=512Mi`: the same size for all four;
- `--min-instances=0`: scales to zero, no idle cost;
- `--max-instances=1`: the test saturates one instance instead of Cloud Run scaling
  horizontally;
- `--concurrency=1000` (Cloud Run's maximum): Cloud Run's request admission does not
  become the bottleneck before the application does.

At the end it prints the four URLs and the value of `TARGET_ALLOWED_HOSTS`, which
must match Step 7's. Suggested test cases, with warm-up:
[`feed-api-targets.md`](feed-api-targets.md).

## Step 10 — Autopilot cluster and outbox worker

### 10.1 Cluster

```bash
gcloud container clusters create-auto breakit \
  --region="$REGION" --release-channel=regular
gcloud container clusters get-credentials breakit --region="$REGION"
kubectl config current-context   # should be gke_<project>_us-central1_breakit
```

Autopilot nodes pull images with the default Compute service account. Make sure it
can read Artifact Registry:

```bash
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$PROJECT_NUMBER-compute@developer.gserviceaccount.com" \
  --role=roles/artifactregistry.reader
```

### 10.2 Namespaces, limits, and the runners' network policy

The same manifests as kind, plus the NetworkPolicy that only exists on GCP:

```bash
kubectl apply -f ops/k8s/base/00-namespaces.yaml
kubectl apply -f ops/k8s/base/01-limits.yaml
kubectl apply -f ops/k8s/gcp/runner-network-policy.yaml
```

The policy lets the runners talk only to DNS and public addresses (the target and
the API's callback). The metadata server (`169.254.169.254`), pods, services, and
the rest of the VPC are blocked — it is the network barrier behind
`TARGET_ALLOWED_HOSTS`, which only checks the host's name. Do not apply it on kind:
there the target is on a private IP (`172.18.0.1`).

### 10.3 Worker permissions

Inside the cluster, the worker uses the pod's service account instead of a
kubeconfig (`KubernetesJobClient` detects this and calls `loadFromCluster()`). It
only creates and reads Jobs:

```bash
kubectl apply -f - <<EOF
apiVersion: v1
kind: ServiceAccount
metadata:
  name: outbox-worker
  namespace: app
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: outbox-worker
  namespace: app
rules:
  - apiGroups: ["batch"]
    resources: ["jobs"]
    verbs: ["create", "get"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: outbox-worker
  namespace: app
subjects:
  - kind: ServiceAccount
    name: outbox-worker
    namespace: app
roleRef:
  kind: Role
  name: outbox-worker
  apiGroup: rbac.authorization.k8s.io
EOF
```

Give the Kubernetes service account access to Cloud SQL via Workload Identity
(always on in Autopilot):

```bash
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --role=roles/cloudsql.client \
  --member="principal://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$PROJECT_ID.svc.id.goog/subject/ns/app/sa/outbox-worker"
```

### 10.4 Worker configuration and secrets

The worker talks to the database through the Auth Proxy at `127.0.0.1`, so its
`DATABASE_URL` differs from the API's:

```bash
kubectl -n app create configmap outbox-worker-env \
  --from-literal=NODE_ENV=production \
  --from-literal=PORT=3001 \
  --from-literal=HOST=0.0.0.0 \
  --from-literal=LOG_LEVEL=info \
  --from-literal=APP_URL="https://api.$DOMAIN" \
  --from-literal=SESSION_DRIVER=cookie \
  --from-literal=RUNNER_CALLBACK_BASE_URL="https://api.$DOMAIN" \
  --from-literal=RUNNER_IMAGE="$AR/k6-runner:$TAG" \
  --from-literal=KUBERNETES_NAMESPACE=app \
  --from-literal=OTEL_SDK_DISABLED=true

kubectl -n app create secret generic outbox-worker-secrets \
  --from-literal=APP_KEY="$(gcloud secrets versions access latest --secret=breakit-app-key)" \
  --from-literal=RUNNER_SHARED_SECRET="$(gcloud secrets versions access latest --secret=breakit-runner-secret)" \
  --from-literal=DATABASE_URL="postgres://breakit:$DB_PASSWORD@127.0.0.1:5432/app"
```

Optional: `--from-literal=RUNNER_NODE_SELECTOR=cloud.google.com/gke-spot=true` in the
configmap puts the runners on Spot pods (~60–70% cheaper). Since the Jobs use
`backoffLimit: 0`, a run interrupted by Google shows up as a failure, with no
automatic retry.

### 10.5 Worker Deployment

The Auth Proxy runs as a *native sidecar* (`initContainers` with
`restartPolicy: Always`): it comes up before the worker and does not stop the pod
from terminating.

```bash
kubectl apply -f - <<EOF
apiVersion: apps/v1
kind: Deployment
metadata:
  name: outbox-worker
  namespace: app
spec:
  replicas: 1
  selector:
    matchLabels:
      app.kubernetes.io/name: outbox-worker
  template:
    metadata:
      labels:
        app.kubernetes.io/name: outbox-worker
    spec:
      serviceAccountName: outbox-worker
      initContainers:
        - name: cloud-sql-proxy
          image: gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.14.1
          restartPolicy: Always
          args: ["--port=5432", "--structured-logs", "$SQL_CONN"]
          securityContext:
            runAsNonRoot: true
          resources:
            requests: { cpu: 100m, memory: 128Mi }
      containers:
        - name: worker
          image: $AR/backend:$TAG
          command: ["node", "ace", "outbox:work"]
          envFrom:
            - configMapRef: { name: outbox-worker-env }
            - secretRef: { name: outbox-worker-secrets }
          resources:
            requests: { cpu: 250m, memory: 512Mi }
            limits: { cpu: 250m, memory: 512Mi }
EOF

kubectl -n app rollout status deploy/outbox-worker
kubectl -n app logs deploy/outbox-worker -c worker -f
```

## Step 11 — Frontend on Cloud Run

`VITE_API_URL` (used by the browser) and `VITE_API_SERVER_URL` (used by the SSR
loaders) are baked into the build:

```bash
docker buildx build --platform linux/amd64 \
  -f frontend/Dockerfile \
  --build-arg VITE_API_URL="https://api.$DOMAIN/api" \
  --build-arg VITE_API_SERVER_URL="https://api.$DOMAIN/api" \
  -t "$AR/frontend:$TAG" --push .

gcloud run deploy breakit-frontend \
  --image="$AR/frontend:$TAG" \
  --region="$REGION" \
  --port=3000 \
  --set-env-vars=NODE_ENV=production \
  --cpu=1 --memory=512Mi \
  --min-instances=0 --max-instances=2 \
  --allow-unauthenticated
```

The build context is the repository root (the Dockerfile copies `tsconfig.base.json`
from there).

## Step 12 — Custom domains

```bash
gcloud beta run domain-mappings create --service=breakit-frontend --domain="app.$DOMAIN" --region="$REGION"
gcloud beta run domain-mappings create --service=breakit-api      --domain="api.$DOMAIN" --region="$REGION"
gcloud beta run domain-mappings describe --domain="app.$DOMAIN" --region="$REGION"
```

`describe` shows the expected record (a `CNAME` to `ghs.googlehosted.com.`). In
Cloudflare, create `app` and `api` as `CNAME` with the **proxy off (gray cloud, "DNS
only")**: Google issues the TLS certificate and needs to see the request directly.
Issuance takes from 15 min to a few hours.

> Cloud Run domain mappings are in *Preview* and only exist in some regions
> (`us-central1` is one of them). The stable alternative is an external Application
> Load Balancer with serverless NEGs, which costs ~US$ 18/month more.

## Step 13 — End-to-end verification

`npm run smoke` depends on Compose, so the verification is manual:

1. `curl https://api.$DOMAIN/api/health` returns 200.
2. Open `https://app.$DOMAIN`, create an account, and log in. Reload a test case's
   page: staying logged in confirms Step 0.
3. Create a `SMOKE` test case pointing at
   `https://feed-go-<project-number>.<region>.run.app` with the step
   `GET /feed?userId=42` and trigger a run.
4. Follow the Job:

   ```bash
   kubectl -n app get jobs -w
   kubectl -n app logs -l app.kubernetes.io/name=test-runner -f
   ```

   The first Job may stay `Pending` for 30–90 s while Autopilot provisions
   capacity. That is expected.
5. The result shows up in the frontend when the callback reaches the API.

## Step 14 — Observability (optional)

The local stack (Alloy, Prometheus, Loki, Tempo, Grafana) is **not recommended** in
the cluster: it would be on 24 hours a day (~US$ 35–55/month, more than everything
else) and Alloy's configuration reads the Docker socket, which Autopilot does not
allow.

With nothing configured, Cloud Run, GKE, and Cloud SQL logs already go to Cloud
Logging (50 GiB/month free tier).

To keep the Grafana dashboards, use the
[Grafana Cloud](https://grafana.com/products/cloud/) free tier:

1. Create a stack and copy, under *Connections → OpenTelemetry (OTLP)*, the endpoint
   and the token.
2. On the API and the worker, change `OTEL_SDK_DISABLED` to `"false"` and add:
   - `OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp-gateway-<region>.grafana.net/otlp`
   - `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic <base64 of instanceId:token>`
     (keep it in Secret Manager or the worker's secret, not in the YAML)
   - `OTEL_EXPORT_LOGS=true` on the worker, if you want its logs in Loki.
3. Under *Frontend Observability*, create an app and rebuild the frontend with
   `--build-arg VITE_FARO_URL=<collector URL>`.
4. Import the dashboards from `ops/observability/grafana/`. Check the datasources'
   UIDs: the Cloud stack's differ from the local ones.

Confirm in *Explore* that traces and logs are arriving before trusting the
dashboards.

## Saving money between presentations

```bash
# Stop the worker (the cluster's main fixed cost)
kubectl -n app scale deploy/outbox-worker --replicas=0

# Stop Cloud SQL (the disk is still billed)
gcloud sql instances patch "$SQL_INSTANCE" --activation-policy=NEVER

# Turn back on
gcloud sql instances patch "$SQL_INSTANCE" --activation-policy=ALWAYS
kubectl -n app scale deploy/outbox-worker --replicas=1
```

To remove everything at the end of the semester: `gcloud projects delete "$PROJECT_ID"`.

## Common problems

| Symptom | Likely cause |
|---|---|
| `exec format error` on Cloud Run or in the pod | image built for `arm64`; redo with `--platform linux/amd64` |
| Login works, but every protected page goes back to `/login` | cookie without `Domain` (Step 0) or a wrong `SESSION_COOKIE_DOMAIN` |
| CORS error in the browser console | `CORS_ORIGIN` differs from `https://app.<domain>` |
| `403 Cross-origin request rejected` on login or when creating a test case | the browser's origin is not in `CORS_ORIGIN` (the Origin check against CSRF) |
| `403 Signup is restricted` | email outside `SIGNUP_ALLOWED_EMAILS` |
| `422 Target host "…" is not allowed` | target host outside `TARGET_ALLOWED_HOSTS` |
| `429 RATE_LIMITED` on login | 5 wrong passwords for the same email in 15 min; the block lasts 15 min (`Retry-After`) |
| API does not start: env validation error | a required variable is missing from `start/env.ts`; in the Cloud Run Job, `PORT` is missing |
| Runner callback gets 401 | `RUNNER_SHARED_SECRET` differs between the API and the worker |
| Job in `ImagePullBackOff` | missing `roles/artifactregistry.reader` (Step 10.1) or a wrong `RUNNER_IMAGE` |
| Worker does not connect to the database | see `kubectl -n app logs deploy/outbox-worker -c cloud-sql-proxy`; check the Workload Identity binding |
| Runner cannot reach the API or the target (timeout) | cluster with private nodes and no internet egress; create a Cloud Router + Cloud NAT in the region |

## Decisions

This guide's choices are recorded in
[ADR-010](../03-decisions/ADR-010-gcp-deployment-topology.md):

- frontend and API as subdomains of the same domain, with cookie
  `Domain=<domain>` and `SameSite=Lax` (replaces the cross-site posture of
  ADR-004/ADR-008);
- the worker inside the cluster, authenticated by the pod's service account, instead
  of on the host with a kubeconfig (ADR-006 still holds for the local environment).
