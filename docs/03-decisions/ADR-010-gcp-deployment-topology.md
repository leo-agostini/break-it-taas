# ADR-010: Topologia de deploy na GCP e cookie de sessão no domínio pai

## Status
Proposed — substitui a postura de cookie cross-site do
[ADR-008](ADR-008-session-auth.md) (e, por extensão, do
[ADR-004](ADR-004-cross-domain-httponly-cookie-auth.md)); complementa o
[ADR-006](ADR-006-compose-first-local-environment.md) para o ambiente em nuvem.

## Data
2026-11-10

## Contexto

O projeto precisa de um ambiente publicado para a entrega acadêmica, com custo
próximo de zero. O guia [`05-operations/deploy-gcp.md`](../05-operations/deploy-gcp.md)
descreve os passos; este ADR registra as decisões por trás dele.

Ao planejar o deploy, apareceu um defeito latente no desenho de sessão. Os
ADR-004 e ADR-008 assumem frontend e API em domínios públicos não relacionados,
com o cookie `breakit-session` emitido sem `Domain` (host-only da API) e
`SameSite=None`. Isso cobre as requisições XHR do navegador para a API, mas
**não cobre os loaders SSR do frontend**:

- As rotas protegidas (`test-cases.$testCaseId.tsx`, `test-cases.new.tsx`)
  chamam `requireServerAuth` no servidor do frontend
  (`frontend/src/lib/server-auth.ts`). Esse código encaminha para a API o header
  `Cookie` que o navegador enviou **ao host do frontend**.
- Um cookie host-only da API nunca é enviado ao host do frontend. O loader chama
  `/auth/check` sem sessão, recebe 401 e redireciona para `/login`, mesmo com o
  usuário logado.
- Localmente o defeito não aparece: cookies ignoram a porta, então
  `localhost:3000` e `localhost:3001` compartilham o cookie.

O defeito vale para qualquer deploy com frontend e API em hosts diferentes,
inclusive duas URLs `*.run.app`: `run.app` está na Public Suffix List, então
dois serviços Cloud Run nunca compartilham cookie.

Uma segunda premissa também muda na nuvem: o ADR-006 coloca o outbox worker no
host porque ele precisa de kubeconfig para criar Jobs no kind. Na GCP não há
"host" equivalente.

## Decisão

### Topologia

| Componente | Onde roda |
|---|---|
| Runners k6 | GKE **Autopilot**, namespace `app` (cobrança por pod-segundo; cluster vazio entre execuções custa só a taxa coberta pelo free tier) |
| Outbox worker | Deployment no mesmo cluster, autenticado pela service account do pod (`KubernetesJobClient` já usa `loadFromCluster()` quando detecta o ambiente in-cluster), com RBAC restrito a `create`/`get` em `jobs` |
| API e frontend (SSR) | Cloud Run, escalando a zero |
| PostgreSQL | Cloud SQL `db-f1-micro`, acessado via Cloud SQL Auth Proxy (socket no Cloud Run, sidecar no worker) |
| Observabilidade | fora do cluster (Grafana Cloud free tier ou Cloud Logging), mantendo a linha do ADR-009 |

O cluster continua rodando só o que precisa da API do Kubernetes, como no
ADR-006 — agora o worker e os runners.

### Sessão

- Frontend e API são publicados como **subdomínios do mesmo domínio pai**:
  `app.<domínio>` e `api.<domínio>` (domain mappings do Cloud Run, DNS na
  Cloudflare em modo "DNS only").
- Nova variável `SESSION_COOKIE_DOMAIN` (opcional em `start/env.ts`). Quando
  definida, o cookie de sessão é emitido com `Domain=<domínio>` e chega aos dois
  hosts. Os atributos do cookie foram extraídos para
  `resolveSessionCookie` (`backend/app/modules/identity/session_cookie.ts`),
  coberto por teste unitário.
- Como os dois hosts passam a ser *same-site*, a produção usa
  `SESSION_SAMESITE=lax` e `SESSION_SECURE=true`. `SameSite=None` deixa de ser
  necessário.
- Localmente nada muda: `SESSION_COOKIE_DOMAIN` fica vazio e o cookie continua
  host-only.

## Alternativas consideradas

### Manter domínios independentes (ADR-004/ADR-008)
- Prós: nenhuma infraestrutura de domínio.
- Contras: os loaders SSR nunca veem a sessão, e o Safari bloqueia o cookie de
  terceiros.
- Rejeitada: o frontend simplesmente não funciona nas rotas protegidas.

### Origem única com proxy de caminho (`/api` → API)
- Prós: cookie host-only funciona, sem atributo `Domain`; nenhum CORS.
- Contras: exige um Application Load Balancer externo (~US$ 18/mês, mais que o
  resto do ambiente) ou Firebase Hosting, que só repassa ao Cloud Run um cookie
  chamado `__session`.
- Rejeitada pelo custo e pela restrição de nome do cookie. Continua sendo o
  caminho natural se o projeto ganhar um load balancer por outro motivo.

### BFF (sessão própria no servidor do frontend)
- Prós: compatível com qualquer topologia de domínios.
- Contras: duplica lógica de sessão no frontend, exatamente o que o ADR-004
  quis evitar.
- Rejeitada: complexidade desproporcional para um problema resolvido por um
  atributo de cookie.

### Frontend na Cloudflare (Pages ou Workers)
- Prós: hospedagem gratuita.
- Contras: Pages é estático e o frontend tem loaders SSR; Workers exige trocar o
  adapter do React Router e o runtime. Sozinho, também não resolve o cookie.
- Rejeitada. A Cloudflare fica só como DNS do domínio.

### Worker fora do cluster (Cloud Run com kubeconfig)
- Prós: cluster com apenas runners, como no kind.
- Contras: Cloud Run escala a zero e o worker faz polling contínuo; seria
  preciso manter uma instância sempre ligada e gerenciar credenciais do cluster
  fora dele.
- Rejeitada: dentro do cluster o worker usa a service account do pod, sem
  kubeconfig nem segredo extra.

## Consequências

- O login passa a funcionar em produção nas rotas com loader SSR, e também no
  Safari: a limitação aceita no ADR-004 deixa de existir.
- O deploy depende de um domínio próprio (~US$ 10/ano). Domain mappings do
  Cloud Run estão em *Preview* e só existem em algumas regiões; `us-central1`
  é uma delas.
- **Todo subdomínio de `<domínio>` recebe o cookie de sessão.** Nenhum outro
  serviço não confiável (nem a API alvo de demonstração) deve ser publicado sob
  o mesmo domínio pai.
- O ambiente local (ADR-006) não muda: worker no host com kubeconfig, cluster
  kind só com runners.

## Endurecimento para o ambiente público

Uma URL pública transforma o serviço num gerador de carga para qualquer um.
Junto com a topologia, entram estes controles:

### Abuso do serviço

- **`TARGET_ALLOWED_HOSTS`**: lista de hosts que um teste pode atingir (host
  exato ou `*.dominio`). Conferida ao criar o test case e a cada nova execução
  (a lista pode mudar entre as duas); fora dela, `422`. Regra pura em
  `load_testing/domain/target_allowlist.ts`.
- **NetworkPolicy dos runners** (`ops/k8s/gcp/runner-network-policy.yaml`):
  só DNS e endereços públicos; metadata server, pods, serviços e VPC
  bloqueados. É a barreira que não depende de DNS — a allowlist confere o nome,
  a política confere o pacote. Não se aplica ao kind, onde o alvo está em IP
  privado.
- **`SIGNUP_ALLOWED_EMAILS`**: cadastro só por convite (e-mail exato ou
  `@dominio`); fora dela, `403`.
- Vazias, as duas listas não restringem nada, para não quebrar o ambiente
  local. O deploy público precisa defini-las (guia, Passo 7).

### Força bruta

- **Login**: `@adonisjs/limiter` com `penalize`, por e-mail: 5 falhas em
  15 min bloqueiam aquele e-mail por 15 min; um login correto zera a contagem.
  A chave é o e-mail, não o IP, porque atrás do Cloud Run o IP do cliente vem de
  `X-Forwarded-For`, que pode ser forjado ou compartilhado. Custo aceito: quem
  sabe o e-mail de alguém consegue bloquear o login dessa pessoa por 15 min.
- **Cadastro**: 10 por minuto por endereço de cliente, contra rajadas de hash
  argon2id. Folgado de propósito: uma turma inteira pode sair pelo mesmo IP.
- Store `database` (tabela `rate_limits`), compartilhado entre instâncias do
  Cloud Run; os testes usam `memory`.
- Excedido o limite: `429` com código `RATE_LIMITED` e `Retry-After`.

### CSRF e cabeçalhos

- **Verificação de `Origin`** (`#middleware/origin_check_middleware`), a
  defesa "verify origin with standard headers" da OWASP: `POST`/`PUT`/`PATCH`/
  `DELETE` com `Origin` fora de `CORS_ORIGIN` recebem `403` antes de o corpo ser
  lido. Fecha o que `SameSite=Lax` deixa passar — um formulário num subdomínio
  irmão é *same-site* e levaria o cookie; e o bodyparser aceita
  `application/x-www-form-urlencoded`, que não dispara preflight de CORS.
  Requisições sem `Origin` passam: não vêm de uma página, logo não carregam o
  cookie de um navegador (callback do runner, loaders SSR, `curl`).
- **Token CSRF do `@adonisjs/shield` desligado**, apesar de o ADR-008 apontá-lo
  como próximo passo: o token exige que o navegador o receba antes do primeiro
  `POST`, e a primeira chamada à API na tela de login roda no servidor do
  frontend — o navegador nunca teria o token. A checagem de `Origin` cobre o
  mesmo ataque sem estado.
- **Cabeçalhos do Shield**: `Strict-Transport-Security` (180 dias,
  `includeSubDomains`), `X-Frame-Options: DENY`, `X-Content-Type-Options:
  nosniff` e `Content-Security-Policy: default-src 'none'; frame-ancestors
  'none'` (a API só serve JSON). O frontend é outro servidor e ainda não envia
  cabeçalhos próprios.
