# Ambiente Local

Pré-requisitos, instalação e todas as formas de subir o stack ou rodar suas
peças manualmente. Para a divisão conceitual, veja
[`02-architecture/system-overview.md`](../02-architecture/system-overview.md).

## Pré-requisitos

- Node.js 22+
- npm 11+
- Bun 1.2+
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

O `backend/.env` alimenta o worker executado no host e a suíte de integração. Copie
o `backend/.env.example` e preencha os segredos. Valores obrigatórios:

```bash
JWT_SECRET=...
JWT_REFRESH_SECRET=...
RUNNER_SHARED_SECRET=...
RUNNER_CALLBACK_BASE_URL=http://<kind-gateway>:3001
DATABASE_URL=postgres://postgres:postgres@localhost:5432/app
```

Valores opcionais:

- `PORT` tem padrão `3001`.
- `KUBERNETES_CONTEXT` não tem padrão e precisa ser definido (`kind-taas-dev` localmente). O worker falha na inicialização em vez de despachar Jobs silenciosamente para o contexto atual do kubectl. O `dev-up.sh` o define para você.
- `KUBERNETES_NAMESPACE` tem padrão `app`.
- `KUBERNETES_QUEUE_ENDPOINT` é opcional.
- `RUNNER_IMAGE` tem padrão `breakit-k6-runner:local`.
- `RUNNER_RUNTIME_CLASS` e `RUNNER_NODE_SELECTOR` ficam vazios localmente; clusters gerenciados os usam para fixar os pods de runner (ex.: GKE Sandbox: `gvisor` com `sandbox.gke.io/runtime=gvisor`).
- `JWT_ACCESS_TTL` tem padrão `15m`, e `JWT_REFRESH_TTL` tem padrão `7d`.
- `CORS_ORIGIN` tem padrão `*`, `COOKIE_SECURE` tem padrão `false`, `COOKIE_SAMESITE` tem padrão `Lax`, e `COOKIE_DOMAIN` não é definido.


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

