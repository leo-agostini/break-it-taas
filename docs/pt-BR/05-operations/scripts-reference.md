# Referência de Scripts

Todo script de `ops/` e todo script npm dos workspaces, com quando executá-lo e
o que ele exige. As instruções de setup estão em
[`local-environment.md`](local-environment.md).

## Scripts de Ops

| Script | Propósito | Quando executar | Pré-requisitos importantes |
| --- | --- | --- | --- |
| `ops/dev-up.sh` | Inicia o cluster, constrói/carrega a imagem do runner, sobe o stack do Compose e executa o worker do outbox em primeiro plano. | A forma normal de começar a trabalhar (`make up`). | Docker, kind, kubectl, Node 24. Defina `SKIP_WORKER=1` para pular o worker e `OBSERVABILITY=1` para adicionar o stack de observabilidade (`make up-obs`). |
| `ops/observability/write-kubeconfig.sh` | Aplica a ServiceAccount somente leitura `telemetry-reader` e grava seu kubeconfig em `ops/observability/.kube/` para o Alloy e o kube-state-metrics. | Chamado pelo `dev-up.sh` com `OBSERVABILITY=1`; execute de novo após recriar o cluster. | Cluster no ar. |
| `ops/dev-down.sh` | Para o stack do Compose. `--cluster` também deleta o cluster, `--volumes` também descarta o volume do banco. | Teardown (`make down` / `make down-all`). | Docker. |
| `ops/smoke-test.sh` | Verificação ponta a ponta: submete uma execução de teste e garante que um resultado chega ao PostgreSQL. | Depois do `dev-up.sh`, para um único sinal de passa/falha. | O stack completo rodando, worker incluído. |
| `ops/lib.sh` | Padrões e helpers compartilhados, incluindo a busca do gateway de host do kind. | Carregado pelos outros scripts de ops. | Defina `WORKLOAD_CONTEXT`, `WORKLOAD_CLUSTER_NAME` ou `APP_NAMESPACE` para sobrescrever os padrões. |
| `ops/kind/bootstrap-workload.sh` | Cria o cluster kind. Idempotente. | Chamado pelo `dev-up.sh`; execute diretamente via `make cluster-up`. | Docker, kind, kubectl. |
| `ops/kind/delete-workload.sh` | Deleta o cluster kind. Não faz nada se ausente. | Teardown (`make cluster-down`). | kind. |
| `ops/kind/probe-callback.sh` | Sonda um endereço do host de dentro de um pod do cluster. | Quando os callbacks do runner não estão chegando. | Cluster rodando; usa por padrão o gateway da rede do kind. |
| `ops/k8s/setup-cluster-base.sh` | Aplica os namespaces `app` e `tests` e os limites de recursos padrão. | Chamado pelo `dev-up.sh`. | O contexto do cluster precisa existir. |
| `ops/k6-runner/*` | Imagem do runner k6, entrypoint e script k6 gerado usado pelos Jobs de runner. | Construído pelo `dev-up.sh`. | Callbacks do runner exigem `RUNNER_SHARED_SECRET` e um `RUNNER_CALLBACK_BASE_URL` alcançável. |

## Scripts de Pacote

`package.json` da raiz:

Os scripts de ops da raiz carregam o `.env` através do `ops/run-with-env.sh`. Os scripts de integração do backend carregam o `backend/.env` para o modo híbrido e o `backend/.env.cluster` para o modo full-cluster.

| Script | Propósito | Quando executar | Pré-requisitos importantes |
| --- | --- | --- | --- |
| `npm run dev` | Executa os scripts de dev dos workspaces através do Turbo. | Desenvolvimento local de ambas as aplicações. | Inicie o worker separadamente para fluxos de despacho. |
| `npm run api` | Executa a API do backend em modo watch. | Quando você quer a API a partir do código-fonte em vez da imagem do Compose. | Variáveis de ambiente do backend e banco alcançável. |
| `npm run worker` | Executa o worker do backend em modo watch. | Desenvolvimento do worker. | Variáveis de ambiente do backend, banco alcançável e acesso ao kube para os jobs de runner. |
| `npm run dev:up` | Sobe tudo e executa o worker em primeiro plano. Igual ao `make up`. | A forma normal de começar a trabalhar. | Docker, kind, kubectl, Node 24. |
| `npm run dev:down` | Para o stack do Compose. Igual ao `make down`. | Teardown. | Docker. |
| `npm run smoke` | Teste de fumaça ponta a ponta. | Depois do `dev:up`, para um único sinal de passa/falha. | Stack completo rodando, worker incluído. |
| `npm run test:integration` | Executa a suíte de integração ponta a ponta. | Mesmos pré-requisitos do teste de fumaça. | Stack completo rodando, worker incluído. |
| `npm run build` | Constrói todos os workspaces através do Turbo. | Release ou validação de CI. | Dependências dos workspaces instaladas. |
| `npm run lint` | Executa o lint em todos os workspaces através do Turbo. | Gate de qualidade local ou de CI. | Dependências dos workspaces instaladas. |
| `npm run format` | Formata todos os workspaces através do Turbo. | Antes de commitar correções só de formatação. | Escreve arquivos. |
| `npm run typecheck` | Verifica tipos em todos os workspaces através do Turbo. | Gate de qualidade local ou de CI. | Dependências dos workspaces instaladas. |
| `npm run commitlint` | Verifica a mensagem do commit mais recente. | Validação de commit/CI. | Exige um commit anterior para comparar a partir de `HEAD~1`. |
| `npm run prepare` | Instala os hooks do Husky. | Normalmente executado pelo ciclo de vida do npm. | Checkout git com Husky instalado. |

`backend/package.json`:

| Script | Propósito | Quando executar | Pré-requisitos importantes |
| --- | --- | --- | --- |
| `npm --workspace backend run dev` | Inicia a API com `node ace serve --hmr`. | Desenvolvimento local da API. | Variáveis de ambiente obrigatórias do backend. |
| `npm --workspace backend run worker:dev` | Inicia o worker do outbox (`node ace outbox:work`). | Desenvolvimento do worker; é isto que o `dev-up.sh` executa. | Variáveis de ambiente obrigatórias do backend e acesso ao kube para os jobs de runner. |
| `npm --workspace backend run test` | Executa as suítes Japa `unit` e `functional`. Nunca precisa de um cluster. | Validação do backend. | PostgreSQL do Compose no ar (os testes funcionais usam o banco `app_test`). |
| `npm --workspace backend run test:unit` | Executa só a suíte `unit` (domínio e adaptador do runner). | Feedback rápido. | Nenhum. |
| `npm --workspace backend run test:integration` | Executa a suíte de integração ponta a ponta contra o stack rodando. | Validação completa. | Stack do Compose no ar, worker rodando, cluster alcançável. |
| `npm --workspace backend run build` | Compila para `build/` com `node ace build`. | Release ou validação de CI. | Dependências instaladas. |
| `npm --workspace backend run start` | Executa a API construída a partir de `build/`. | Execução local da API em estilo de produção. | Execute `build` primeiro. |
| `npm --workspace backend run worker:start` | Executa o worker construído a partir de `build/`. | Execução local do worker em estilo de produção. | Execute `build` primeiro. |
| `npm --workspace backend run migrate:latest` | Aplica as migrações Lucid pendentes (`node ace migration:run`). | Antes de usar um banco novo ou alterado. | `DATABASE_URL` correta. |
| `npm --workspace backend run migrate:rollback` | Reverte o último lote de migrações. | Rollback local de schema. | `DATABASE_URL` correta; use com cuidado. |
| `npm --workspace backend run lint` | Executa as verificações do Biome no backend. | Gate de qualidade do backend. | Dependências instaladas. |
| `npm --workspace backend run format` | Formata os arquivos do backend. | Correções de formatação. | Escreve arquivos. |
| `npm --workspace backend run typecheck` | Verifica tipos do backend sem emitir arquivos. | Gate de qualidade do backend. | Dependências instaladas. |

`frontend/package.json`:

| Script | Propósito | Quando executar | Pré-requisitos importantes |
| --- | --- | --- | --- |
| `npm --workspace frontend run dev` | Inicia o servidor de dev do React Router. | Desenvolvimento do frontend. | Configure env/proxy da API para o backend alvo. |
| `npm --workspace frontend run build` | Constrói o frontend. | Release ou validação de CI. | Dependências instaladas. |
| `npm --workspace frontend run start` | Serve o frontend construído em `0.0.0.0:3000`. | Execução local em estilo de produção. | Execute `build` primeiro. |
| `npm --workspace frontend run lint` | Executa as verificações do Biome no frontend. | Gate de qualidade do frontend. | Dependências instaladas. |
| `npm --workspace frontend run format` | Formata os arquivos do frontend. | Correções de formatação. | Escreve arquivos. |
| `npm --workspace frontend run typecheck` | Gera os tipos do React Router e executa o TypeScript. | Gate de qualidade do frontend. | Dependências instaladas. |

