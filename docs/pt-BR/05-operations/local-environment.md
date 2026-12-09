# Ambiente Local

Pré-requisitos, instalação e todas as formas de subir o stack ou rodar suas
peças manualmente. Para a divisão conceitual, veja
[`02-architecture/system-overview.md`](../02-architecture/system-overview.md).

## Pré-requisitos

- Node.js 24+ (`nvm install && nvm use` lê o `.nvmrc`)
- npm 11+
- Docker
- PostgreSQL 16, Docker Compose ou PostgreSQL dentro do cluster
- kubectl
- kind
- curl
- make (opcional; os targets do Makefile envolvem os scripts de `ops/`)

## Instalar Dependências

Execute a partir da raiz do repositório:

```bash
npm install
```

Se os scripts de shell não estiverem executáveis no seu checkout, torne-os executáveis uma vez:

```bash
chmod +x ops/*.sh ops/kind/*.sh ops/k8s/*.sh
```

## Subir Tudo

Um comando sobe todo o ambiente e deixa o worker do outbox
rodando em primeiro plano:

```bash
./ops/dev-up.sh          # ou: make up
```

Ele faz cinco coisas, nesta ordem:

1. cria o cluster kind se ele não existir, e aplica os namespaces `app` e
   `tests`
2. constrói a imagem do runner k6 e a carrega no cluster
3. inicia o stack do Compose — API, frontend, PostgreSQL e o target de carga
4. aguarda a API reportar-se saudável
5. executa o worker do outbox na sua máquina, em primeiro plano

Ctrl-C para o worker e deixa todo o resto no ar. Para derrubar:

```bash
./ops/dev-down.sh              # para o Compose, mantém o cluster
./ops/dev-down.sh --cluster    # também deleta o cluster
./ops/dev-down.sh --volumes    # também descarta o volume do PostgreSQL
```

Passe `SKIP_WORKER=1` se quiser o stack sem o worker acoplado — útil
quando você preferir rodá-lo do seu editor ou de um depurador.

### Observabilidade (opcional)

```bash
OBSERVABILITY=1 ./ops/dev-up.sh   # ou: make up-obs
```

Isso adiciona Grafana (`http://localhost:3002`, `admin`/`admin`), Prometheus,
Loki, Tempo, Alloy e kube-state-metrics, liga o SDK OpenTelemetry da API e
constrói o frontend com o Grafana Faro. A pasta **Break It TaaS** no Grafana
tem cinco dashboards:

- **Services Overview:** requisições da API no último minuto, erros e taxa de
  erro, latência e CPU/memória/disco/rede por contêiner, além de PostgreSQL e
  logs.
- **Test Runners:** contêineres de runner ativos, pendentes, concluídos e
  falhos, seus recursos e seus logs.
- **Frontend:** sessões, visualizações de página, exceções, erros de console e
  de API, e Core Web Vitals.
- **Outbox Worker:** se o worker está no ar, o backlog do outbox e a idade do
  evento mais antigo (lidos do PostgreSQL, então continuam corretos com o worker
  parado), resultados e durações de despacho, o runtime Node.js do worker e seus
  logs.
- **Logs Explorer:** todas as fontes de log em um só lugar.

O cluster é lido de fora com uma ServiceAccount somente leitura, então ele
continua rodando apenas Jobs de runner. Veja o
[ADR-009](../03-decisions/ADR-009-observability-collected-outside-cluster.md)
e [`observability.md`](observability.md).

### Onde cada peça roda

| Peça | Roda em | Alcançável em |
| --- | --- | --- |
| API | Docker Compose | `http://localhost:3001` |
| Frontend | Docker Compose | `http://localhost:3000` |
| PostgreSQL | Docker Compose | `postgres://postgres:postgres@localhost:5432/app` |
| Target de carga (a API sob teste) | Docker Compose | `http://localhost:8080` |
| Jobs de runner k6 | cluster kind `taas-dev` | namespace `app` |
| Worker do outbox | seu host | — |

O worker é a única peça que não pode rodar no Compose: ele despacha
Jobs do Kubernetes, então precisa do seu kubeconfig. Essa é toda a razão pela qual o
`dev-up.sh` termina iniciando-o em vez de entregar a tarefa ao Compose.

O cluster roda *apenas* Jobs de runner. Nada é servido dele para o host, então
ele não precisa de controlador de ingress, nem de load balancer, nem de portas publicadas.

### Como os pods de runner alcançam o host

Os pods de runner rodam dentro do cluster e não conseguem alcançar `localhost`. As duas coisas
que eles chamam — o endpoint de callback na API e o target de carga — são
publicadas no host, então passam pelo gateway da rede do kind (normalmente
`172.18.0.1`, atribuído pelo Docker e não fixo). O `dev-up.sh` resolve esse
endereço e o imprime; a suíte de integração o resolve da mesma forma.

Se os callbacks não estão chegando, sonde o caminho diretamente:

```bash
bash ops/kind/probe-callback.sh
```

### Rodando as peças manualmente

A API e o frontend são serviços comuns do Compose:

```bash
docker compose up -d postgres backend
docker compose logs -f backend
```

Para rodar a API a partir do código-fonte em vez da imagem, pare o serviço do Compose e
use o script do workspace:

```bash
docker compose stop backend
npm run api
```

As migrações rodam a partir do host contra `DATABASE_URL`:

```bash
npm --workspace backend run migrate:latest
```

### Ambiente do backend

O `backend/.env` alimenta a API/worker executados no host e a suíte de integração. Copie
o `backend/.env.example`, gere o `APP_KEY` com `node ace generate:key` (dentro de
`backend/`) e preencha os segredos. Valores obrigatórios:

```bash
PORT=3001
HOST=0.0.0.0
LOG_LEVEL=info
APP_KEY=...
APP_URL=http://localhost:3001
SESSION_DRIVER=cookie
RUNNER_SHARED_SECRET=...
RUNNER_CALLBACK_BASE_URL=http://<kind-gateway>:3001
DATABASE_URL=postgres://postgres:postgres@localhost:5432/app
```

Valores opcionais:

- `KUBERNETES_CONTEXT` não tem padrão e precisa ser definido (`kind-taas-dev` localmente). O worker falha na inicialização em vez de despachar Jobs silenciosamente para o contexto atual do kubectl. O `dev-up.sh` o define para você.
- `KUBERNETES_NAMESPACE` tem padrão `app`.
- `RUNNER_IMAGE` tem padrão `breakit-k6-runner:local`.
- `RUNNER_RUNTIME_CLASS` e `RUNNER_NODE_SELECTOR` ficam vazios localmente; clusters gerenciados os usam para fixar os pods de runner (ex.: GKE Sandbox: `gvisor` com `sandbox.gke.io/runtime=gvisor`).
- `CORS_ORIGIN` tem padrão `*` (reflete a origem da requisição; só para desenvolvimento local) e aceita uma allowlist separada por vírgulas em produção.
- `SESSION_SAMESITE` tem padrão `lax` e `SESSION_SECURE` fica ligado em produção; deploys entre domínios usam `SESSION_SAMESITE=none` (veja o ADR-008).
- Os testes leem `backend/.env.test` por cima do `.env`; ele aponta para um banco `app_test` separado, que a suíte funcional cria e migra.


## Rodar o Frontend

Para desenvolvimento local do frontend contra um backend local:

```bash
export VITE_API_URL='/api'
export VITE_API_PROXY_TARGET='http://localhost:3001'
npm --workspace frontend run dev
```

Para uma execução local do frontend em estilo de produção:

```bash
npm --workspace frontend run build
npm --workspace frontend run start
```

O frontend nunca é implantado no cluster — o `ops/dev-up.sh` o serve do Compose em `http://localhost:3000`. Para rodar apenas esse serviço:

```bash
docker compose up -d frontend
```

Ele é construído a partir da raiz do repositório, porque o `frontend/Dockerfile` copia o `tsconfig.base.json` da raiz do workspace.

