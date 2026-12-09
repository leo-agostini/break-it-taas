# Deploy na GCP (GKE Autopilot + Cloud Run)

Guia passo a passo para publicar o Break It TaaS na Google Cloud com custo
acadêmico (~US$ 20–30/mês, ou US$ 0 dentro do crédito de avaliação de US$ 300).

> Preços citados são de lista em `us-central1` e mudam com o tempo — confira na
> [calculadora da GCP](https://cloud.google.com/products/calculator) antes de
> criar os recursos.

## Arquitetura alvo

A divisão é a mesma do ambiente local (ADR-006): o cluster roda **só** o que
precisa da API do Kubernetes; todo o resto fica em serviços gerenciados.

```text
                    Cloudflare DNS (app.<domínio>, api.<domínio>)
                                   │
            ┌──────────────────────┴──────────────────────┐
            ▼                                             ▼
  Cloud Run: breakit-frontend  ── SSR loaders ──▶  Cloud Run: breakit-api
  (React Router, Node)                              (AdonisJS)
                                                        │  ▲
                                         unix socket    │  │ callback HMAC
                                                        ▼  │ (HTTPS público)
                                              Cloud SQL (PostgreSQL 16)
                                                        ▲  │
                                  Cloud SQL Auth Proxy  │  │
  ┌─────────────── GKE Autopilot: breakit ──────────────┼──┼──────────┐
  │  namespace app                                      │  │          │
  │   Deployment outbox-worker ─(cria Jobs)─▶ Job k6-runner ──────────┼──▶ API alvo
  └───────────────────────────────────────────────────────────────────┘    (ex.: Cloud Run
                                                                            feed-go, feed-node…)
```

| Componente | Serviço | Custo aproximado/mês |
|---|---|---|
| Runners k6 | GKE Autopilot (paga por pod-segundo) | taxa do cluster coberta pelo free tier + centavos por execução |
| Outbox worker | Deployment no mesmo cluster | ~US$ 10 |
| API + frontend | Cloud Run (escala a zero) | ~US$ 0 |
| PostgreSQL | Cloud SQL `db-f1-micro` | ~US$ 10 |
| Imagens | Artifact Registry | < US$ 1 |
| Domínio | registrador qualquer + DNS gratuito na Cloudflare | ~US$ 10/ano |
| APIs alvo (`feed-*`) | Cloud Run, escala a zero | ~US$ 0 parado; centavos por teste |
| Observabilidade | Grafana Cloud free tier (opcional) | US$ 0 |

## Por onde começar

Siga os passos na ordem — cada um depende do anterior:

0. Entender o pré-requisito do cookie de sessão — **bloqueador se ignorado**
1. Conta, projeto, billing e alerta de orçamento
2. Variáveis de shell
3. Domínio e DNS
4. Imagens no Artifact Registry
5. Segredos
6. Cloud SQL
7. Migrations
8. API no Cloud Run
9. APIs alvo (feed API em quatro linguagens)
10. Cluster Autopilot e outbox worker
11. Frontend no Cloud Run
12. Domínios customizados
13. Verificação ponta a ponta
14. Observabilidade (opcional)

---

## Passo 0 — Pré-requisito: domínio do cookie de sessão

**Sem isso o deploy não funciona**, mesmo que todos os serviços subam. O código
já suporta (`SESSION_COOKIE_DOMAIN`); este passo explica por que a variável é
obrigatória em produção. A decisão completa está no
[ADR-010](../03-decisions/ADR-010-gcp-deployment-topology.md).

As rotas protegidas do frontend (`test-cases.$testCaseId.tsx`,
`test-cases.new.tsx`) rodam `loader`s no servidor que chamam
`requireServerAuth` (`frontend/src/lib/server-auth.ts`). Esse loader encaminha
para a API o header `Cookie` que o navegador mandou **para o host do
frontend**. Sem atributo `Domain`, o cookie `breakit-session` pertence só ao
host da API: o navegador nunca o envia para o host do frontend, o loader recebe
401 e redireciona para `/login` — em loop.

Localmente isso não aparece porque cookies ignoram a porta: `localhost:3000` e
`localhost:3001` são o mesmo host para o cookie.

Por isso frontend e API são publicados como subdomínios do mesmo domínio
(`app.<domínio>` e `api.<domínio>`), e a API roda com
`SESSION_COOKIE_DOMAIN=<domínio>` (já incluído no `backend.env.yaml` do
Passo 7). Com isso os dois hosts são *same-site*: `SameSite=Lax` basta e o
login funciona também no Safari.

> Usar só as URLs `*.run.app` não resolve: `run.app` está na Public Suffix
> List, então dois serviços Cloud Run nunca compartilham cookie.
>
> Todo subdomínio de `<domínio>` recebe o cookie de sessão. Não publique nada
> não confiável sob o mesmo domínio.

## Passo 1 — Conta, projeto, billing e alerta de orçamento

1. Crie uma conta em <https://cloud.google.com> (contas novas recebem US$ 300
   de crédito por 90 dias).
2. Instale o [gcloud CLI](https://cloud.google.com/sdk/docs/install) e o plugin
   de autenticação do GKE:

   ```bash
   gcloud components install gke-gcloud-auth-plugin
   gcloud auth login
   ```

3. Crie o projeto e vincule o billing:

   ```bash
   gcloud projects create breakit-taas-<sufixo-único>
   gcloud config set project breakit-taas-<sufixo-único>
   gcloud billing accounts list
   gcloud billing projects link breakit-taas-<sufixo-único> --billing-account=<ID_DA_CONTA>
   ```

4. Crie um alerta de orçamento **antes** de qualquer recurso:

   ```bash
   gcloud billing budgets create \
     --billing-account=<ID_DA_CONTA> \
     --display-name="breakit" \
     --budget-amount=30USD \
     --threshold-rule=percent=0.5 \
     --threshold-rule=percent=0.9 \
     --threshold-rule=percent=1.0
   ```

5. Habilite as APIs:

   ```bash
   gcloud services enable \
     run.googleapis.com \
     sqladmin.googleapis.com \
     container.googleapis.com \
     artifactregistry.googleapis.com \
     secretmanager.googleapis.com
   ```

## Passo 2 — Variáveis de shell

Todos os comandos seguintes usam estas variáveis. Rode-as em cada terminal novo.

```bash
export PROJECT_ID=$(gcloud config get-value project)
export PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
export REGION=us-central1             # free tiers, domain mappings e menor preço
export DOMAIN=seudominio.com          # domínio que você controla
export AR="$REGION-docker.pkg.dev/$PROJECT_ID/breakit"
export TAG=$(git rev-parse --short HEAD)
export SQL_INSTANCE=breakit-db
export SQL_CONN="$PROJECT_ID:$REGION:$SQL_INSTANCE"
export RUN_SA="breakit-run@$PROJECT_ID.iam.gserviceaccount.com"
```

`us-central1` é a recomendação: tem o free tier mais amplo, suporta domain
mappings do Cloud Run e é mais barata que `southamerica-east1`. A latência
extra (~150 ms a partir do Brasil) é irrelevante aqui, porque os runners e a
API alvo ficam na mesma região.

## Passo 3 — Domínio e DNS

1. Registre um domínio (qualquer registrador; a própria Cloudflare vende pelo
   preço de custo) e aponte os nameservers para a Cloudflare (plano Free).
2. Verifique a posse do domínio no Google, necessário para os domain mappings
   do Passo 12:

   ```bash
   gcloud domains verify "$DOMAIN"
   ```

   O comando abre o Search Console, que pede um registro `TXT`. Crie-o no
   painel de DNS da Cloudflare e conclua a verificação.

Os registros `app` e `api` são criados no Passo 12, depois que os serviços
existirem.

## Passo 4 — Imagens no Artifact Registry

```bash
gcloud artifacts repositories create breakit \
  --repository-format=docker --location="$REGION"
gcloud auth configure-docker "$REGION-docker.pkg.dev"
```

> **Mac com Apple Silicon:** construa sempre com `--platform linux/amd64`. Uma
> imagem `arm64` sobe no Cloud Run/GKE com `exec format error`.

```bash
# Backend (mesma imagem para API, migrations e worker)
docker buildx build --platform linux/amd64 \
  -t "$AR/backend:$TAG" --push ./backend

# Runner k6
docker buildx build --platform linux/amd64 \
  -t "$AR/k6-runner:$TAG" --push ./ops/k6-runner
```

O frontend fica para o Passo 11: as variáveis `VITE_*` são embutidas no build,
e a imagem é construída quando a URL da API já está definida.

## Passo 5 — Segredos

Gere os segredos uma única vez. **API e worker precisam dos mesmos valores**: o
worker assina a configuração do runner com `RUNNER_SHARED_SECRET`, e a API
valida o callback com ele (ver `02-architecture/hmac-explained.md`).

```bash
export DB_PASSWORD=$(openssl rand -hex 24)   # hex: dispensa URL-encoding

printf '%s' "$(openssl rand -base64 32)" | gcloud secrets create breakit-app-key --data-file=-
printf '%s' "$(openssl rand -hex 32)"    | gcloud secrets create breakit-runner-secret --data-file=-
printf '%s' "postgres://breakit:$DB_PASSWORD@/app?host=/cloudsql/$SQL_CONN" \
  | gcloud secrets create breakit-database-url --data-file=-
```

Crie a service account dos serviços Cloud Run e dê a ela acesso aos segredos e
ao Cloud SQL:

```bash
gcloud iam service-accounts create breakit-run --display-name="Break It Cloud Run"
for role in roles/secretmanager.secretAccessor roles/cloudsql.client; do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:$RUN_SA" --role="$role"
done
```

Guarde `DB_PASSWORD` em um gerenciador de senhas; ele é usado de novo no Passo 10.

## Passo 6 — Cloud SQL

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

`--edition=ENTERPRISE` é obrigatório: no PostgreSQL 16 o padrão é *Enterprise
Plus*, que não aceita `db-f1-micro` e custa muito mais. A criação leva ~10 min.

Nenhum IP precisa ser liberado: Cloud Run e o worker se conectam pelo Cloud SQL
Auth Proxy, que autentica via IAM.

## Passo 7 — Migrations

Rode as migrations como um Cloud Run Job, usando a imagem do backend. Primeiro
crie o arquivo de variáveis compartilhado pela API e pelo job
(`ops/gcp/backend.env.yaml`, sem segredos):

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
# Controles de abuso (ADR-010): só as quatro APIs alvo do Passo 9, e só
# e-mails convidados. Ajuste a lista de e-mails para a sua turma/banca.
TARGET_ALLOWED_HOSTS: feed-node-$PROJECT_NUMBER.$REGION.run.app,feed-go-$PROJECT_NUMBER.$REGION.run.app,feed-python-$PROJECT_NUMBER.$REGION.run.app,feed-rust-$PROJECT_NUMBER.$REGION.run.app
SIGNUP_ALLOWED_EMAILS: "voce@$DOMAIN,@universidade.edu.br"
EOF

# Jobs não recebem PORT automaticamente, mas o schema de env exige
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

Em deploys futuros com migrations novas: `gcloud run jobs update breakit-migrate
--image="$AR/backend:$TAG" --region="$REGION"` e execute de novo.

## Passo 8 — API no Cloud Run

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

- `PORT` é reservado no Cloud Run: ele é injetado a partir de `--port`, por isso
  não está no `backend.env.yaml`.
- `--allow-unauthenticated` é necessário: o navegador e os callbacks dos
  runners chamam a API publicamente. A proteção do callback é o HMAC.
- Teste: `curl "$(gcloud run services describe breakit-api --region=$REGION --format='value(status.url)')/api/health"`.

## Passo 9 — APIs alvo (feed API em quatro linguagens)

Em produção o alvo é a API do usuário. Para a apresentação, o repositório traz a
mesma API de feed social em JavaScript, Go, Python e Rust
([`targets/feed-api/`](../../../targets/feed-api/SPEC.md)): mesmo contrato, mesmos
dados e mesmo tamanho, para comparar as linguagens sob a mesma carga.

```bash
PROJECT_ID="$PROJECT_ID" REGION="$REGION" ./targets/feed-api/deploy-cloud-run.sh
# Só para conferir os comandos: DRY_RUN=1 PROJECT_ID=... ./targets/feed-api/deploy-cloud-run.sh
```

O script constrói as imagens `linux/amd64`, envia ao Artifact Registry e cria os
serviços `feed-node`, `feed-go`, `feed-python` e `feed-rust`, todos com:

- `--cpu=1 --memory=512Mi`: o mesmo tamanho para os quatro;
- `--min-instances=0`: escala a zero, sem custo parado;
- `--max-instances=1`: o teste satura uma instância em vez de o Cloud Run
  escalar horizontalmente;
- `--concurrency=1000` (máximo do Cloud Run): a admissão de requisições do
  Cloud Run não vira o gargalo antes da aplicação.

No fim ele imprime as quatro URLs e o valor de `TARGET_ALLOWED_HOSTS`, que deve
bater com o do Passo 7. Casos de teste sugeridos, com aquecimento:
[`feed-api-targets.md`](feed-api-targets.md).

## Passo 10 — Cluster Autopilot e outbox worker

### 10.1 Cluster

```bash
gcloud container clusters create-auto breakit \
  --region="$REGION" --release-channel=regular
gcloud container clusters get-credentials breakit --region="$REGION"
kubectl config current-context   # deve ser gke_<projeto>_us-central1_breakit
```

Os nós do Autopilot puxam imagens com a service account padrão do Compute.
Garanta a leitura do Artifact Registry:

```bash
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$PROJECT_NUMBER-compute@developer.gserviceaccount.com" \
  --role=roles/artifactregistry.reader
```

### 10.2 Namespaces, limites e política de rede dos runners

Os mesmos manifests do kind, mais a NetworkPolicy que só existe na GCP:

```bash
kubectl apply -f ops/k8s/base/00-namespaces.yaml
kubectl apply -f ops/k8s/base/01-limits.yaml
kubectl apply -f ops/k8s/gcp/runner-network-policy.yaml
```

A política deixa os runners falarem só com DNS e endereços públicos (o alvo e
o callback da API). Metadata server (`169.254.169.254`), pods, serviços e o
resto da VPC ficam bloqueados — é a barreira de rede por trás do
`TARGET_ALLOWED_HOSTS`, que só confere o nome do host. Não aplique no kind:
lá o alvo está num IP privado (`172.18.0.1`).

### 10.3 Permissões do worker

Dentro do cluster, o worker usa a service account do pod em vez de kubeconfig
(`KubernetesJobClient` detecta isso e chama `loadFromCluster()`). Ele só cria e
lê Jobs:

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

Dê à service account do Kubernetes acesso ao Cloud SQL via Workload Identity
(sempre ativo no Autopilot):

```bash
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --role=roles/cloudsql.client \
  --member="principal://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$PROJECT_ID.svc.id.goog/subject/ns/app/sa/outbox-worker"
```

### 10.4 Configuração e segredos do worker

O worker fala com o banco pelo Auth Proxy em `127.0.0.1`, então o seu
`DATABASE_URL` é diferente do da API:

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

Opcional: `--from-literal=RUNNER_NODE_SELECTOR=cloud.google.com/gke-spot=true`
no configmap coloca os runners em pods Spot (~60–70% mais baratos). Como os
Jobs usam `backoffLimit: 0`, uma execução interrompida pelo Google aparece como
falha, sem nova tentativa automática.

### 10.5 Deployment do worker

O Auth Proxy roda como *native sidecar* (`initContainers` com
`restartPolicy: Always`): ele sobe antes do worker e não impede o pod de
encerrar.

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

## Passo 11 — Frontend no Cloud Run

`VITE_API_URL` (usada pelo navegador) e `VITE_API_SERVER_URL` (usada pelos
loaders SSR) são embutidas no build:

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

O contexto de build é a raiz do repositório (o Dockerfile copia
`tsconfig.base.json` de lá).

## Passo 12 — Domínios customizados

```bash
gcloud beta run domain-mappings create --service=breakit-frontend --domain="app.$DOMAIN" --region="$REGION"
gcloud beta run domain-mappings create --service=breakit-api      --domain="api.$DOMAIN" --region="$REGION"
gcloud beta run domain-mappings describe --domain="app.$DOMAIN" --region="$REGION"
```

O `describe` mostra o registro esperado (um `CNAME` para
`ghs.googlehosted.com.`). Na Cloudflare, crie `app` e `api` como `CNAME` com o
**proxy desligado (nuvem cinza, "DNS only")**: o Google emite o certificado TLS
e precisa enxergar a requisição diretamente. A emissão leva de 15 min a algumas
horas.

> Domain mappings do Cloud Run estão em *Preview* e só existem em algumas
> regiões (`us-central1` é uma delas). A alternativa estável é um Application
> Load Balancer externo com serverless NEGs, que custa ~US$ 18/mês a mais.

## Passo 13 — Verificação ponta a ponta

O `npm run smoke` depende do Compose, então a verificação é manual:

1. `curl https://api.$DOMAIN/api/health` responde 200.
2. Abra `https://app.$DOMAIN`, crie uma conta e faça login. Recarregue a página
   de um test case: continuar logado confirma o Passo 0.
3. Crie um test case `SMOKE` apontando para
   `https://feed-go-<número-do-projeto>.<região>.run.app` com o step
   `GET /feed?userId=42` e dispare uma execução.
4. Acompanhe o Job:

   ```bash
   kubectl -n app get jobs -w
   kubectl -n app logs -l app.kubernetes.io/name=test-runner -f
   ```

   O primeiro Job pode ficar `Pending` por 30–90 s enquanto o Autopilot
   provisiona capacidade. Isso é esperado.
5. O resultado aparece no frontend quando o callback chega à API.

## Passo 14 — Observabilidade (opcional)

A pilha local (Alloy, Prometheus, Loki, Tempo, Grafana) **não é recomendada**
no cluster: ficaria ligada 24 h por dia (~US$ 35–55/mês, mais que todo o resto)
e a configuração do Alloy lê o socket do Docker, o que o Autopilot não permite.

Sem configurar nada, logs de Cloud Run, GKE e Cloud SQL já vão para o Cloud
Logging (free tier de 50 GiB/mês).

Para manter os dashboards do Grafana, use o free tier do
[Grafana Cloud](https://grafana.com/products/cloud/):

1. Crie uma stack e copie, em *Connections → OpenTelemetry (OTLP)*, o endpoint
   e o token.
2. Na API e no worker, troque `OTEL_SDK_DISABLED` para `"false"` e adicione:
   - `OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp-gateway-<região>.grafana.net/otlp`
   - `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic <base64 de instanceId:token>`
     (guarde no Secret Manager ou no secret do worker, não no YAML)
   - `OTEL_EXPORT_LOGS=true` no worker, se quiser os logs dele no Loki.
3. Em *Frontend Observability*, crie uma app e reconstrua o frontend com
   `--build-arg VITE_FARO_URL=<URL do coletor>`.
4. Importe os dashboards de `ops/observability/grafana/`. Confira os UIDs dos
   datasources: os da stack Cloud são diferentes dos locais.

Confirme em *Explore* que traces e logs estão chegando antes de confiar nos
dashboards.

## Economizando entre apresentações

```bash
# Para o worker (principal custo fixo do cluster)
kubectl -n app scale deploy/outbox-worker --replicas=0

# Para o Cloud SQL (o disco continua sendo cobrado)
gcloud sql instances patch "$SQL_INSTANCE" --activation-policy=NEVER

# Religar
gcloud sql instances patch "$SQL_INSTANCE" --activation-policy=ALWAYS
kubectl -n app scale deploy/outbox-worker --replicas=1
```

Para remover tudo ao final do semestre: `gcloud projects delete "$PROJECT_ID"`.

## Problemas comuns

| Sintoma | Causa provável |
|---|---|
| `exec format error` no Cloud Run ou no pod | imagem construída para `arm64`; refaça com `--platform linux/amd64` |
| Login funciona, mas toda página protegida volta para `/login` | cookie sem `Domain` (Passo 0) ou `SESSION_COOKIE_DOMAIN` errado |
| Erro de CORS no console do navegador | `CORS_ORIGIN` diferente de `https://app.<domínio>` |
| `403 Cross-origin request rejected` no login ou ao criar test case | a origem do navegador não está em `CORS_ORIGIN` (checagem de Origin contra CSRF) |
| `403 Signup is restricted` | e-mail fora de `SIGNUP_ALLOWED_EMAILS` |
| `422 Target host "…" is not allowed` | host do alvo fora de `TARGET_ALLOWED_HOSTS` |
| `429 RATE_LIMITED` no login | 5 senhas erradas para o mesmo e-mail em 15 min; o bloqueio dura 15 min (`Retry-After`) |
| API não sobe: erro de validação de env | variável obrigatória ausente em `start/env.ts`; no Cloud Run Job, falta `PORT` |
| Callback do runner recebe 401 | `RUNNER_SHARED_SECRET` diferente entre API e worker |
| Job em `ImagePullBackOff` | falta `roles/artifactregistry.reader` (Passo 10.1) ou `RUNNER_IMAGE` errado |
| Worker não conecta no banco | veja `kubectl -n app logs deploy/outbox-worker -c cloud-sql-proxy`; confira o binding de Workload Identity |
| Runner não alcança a API ou o alvo (timeout) | cluster com nós privados sem saída para a internet; crie um Cloud Router + Cloud NAT na região |

## Decisões

As escolhas deste guia estão registradas no
[ADR-010](../03-decisions/ADR-010-gcp-deployment-topology.md):

- frontend e API como subdomínios do mesmo domínio, com cookie
  `Domain=<domínio>` e `SameSite=Lax` (substitui a postura cross-site dos
  ADR-004/ADR-008);
- worker dentro do cluster, autenticado pela service account do pod, em vez de
  no host com kubeconfig (o ADR-006 continua valendo para o ambiente local).
