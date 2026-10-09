# Fundamentos de Kubernetes (Focado no Projeto)

Este guia é uma introdução prática a Kubernetes usando exatamente a configuração deste repositório.
O cluster local é o **kind** (Kubernetes upstream em Docker) — veja a
[ADR-005](../03-decisions/ADR-005-kind-over-k3d-for-local-cluster.md) para entender por que ele
substituiu o k3d.
Ele explica os conceitos centrais, o que nossos arquivos YAML fazem, os scripts que usamos e os comandos mais comuns.

## 1) Conceitos centrais

## Cluster
Um **cluster** é o ambiente Kubernetes completo (control plane + máquinas worker) onde as cargas de trabalho rodam.

Neste projeto existe um único cluster local:
- `taas-dev` (contexto kubectl `kind-taas-dev`): backend, banco, workers, jobs do k6

## Node
Um **node** é uma máquina do cluster que executa pods.

No kind, os nodes são contêineres Docker rodando Kubernetes upstream via kubeadm.
O cluster local tem um node de control plane e dois workers — capacidade suficiente
para vários Jobs de runner ao mesmo tempo. Nenhum node carrega labels especiais nem
portas publicadas, porque nada é servido do cluster para o host.

## Namespace
Um **namespace** é uma partição lógica dentro de um cluster.

Neste projeto:
- `app`: onde os Jobs de runner são criados
- `tests`: namespace reservado para testes

Não existe namespace `data`. O PostgreSQL roda fora do cluster, então não há
camada de dados a particionar.

## Pod
Um **pod** é a menor unidade implantável do Kubernetes (um ou mais contêineres fortemente acoplados).

Aqui existe apenas um tipo de pod:
- `testrun-*`: um job de runner k6 de execução única, criado pelo worker

Os pods de API e worker que antes rodavam aqui agora rodam no Compose e no seu
host, respectivamente.

## Deployment
Um **deployment** gerencia pods de longa duração e atualizações graduais (rolling updates).

Este projeto não roda mais nenhum. A API, o worker, o frontend, o banco de dados e o
target de carga todos vivem fora do cluster — veja a
[ADR-006](../03-decisions/ADR-006-compose-first-local-environment.md). O
cluster executa apenas Jobs, então nada aqui precisa de rolling updates.

## StatefulSet
Um **statefulset** serve para cargas com estado que precisam de identidade/armazenamento estáveis.

Também nenhum. O PostgreSQL era um StatefulSet dentro do cluster; agora roda no Docker
Compose, o que mantém o cluster sem estado e descartável.

## Service
Um **service** oferece rede estável para pods selecionados por labels.

Nenhum também, pelo mesmo motivo: os Jobs de runner são a única carga de trabalho, e nada
chama *para dentro* deles. Os pods de runner fazem chamadas de saída — para o endpoint de
callback da API e para o target de carga — e ambos estão no host, alcançados
através do gateway de rede do kind (normalmente `172.18.0.1`) em vez de por DNS
de Service.

## Ingress
Um **ingress** mapeia host/caminho HTTP externo para services internos.

Não é usado. Um controlador de ingress existia enquanto a API rodava no cluster; com
a API no Compose não há nada para rotear, então o ingress-nginx e os mapeamentos de
porta do host foram removidos.


## Job / CronJob
- **Job**: execução em lote, uma única vez
- **CronJob**: jobs recorrentes agendados

Exemplos:
- job de runner k6 `testrun-*` (uma execução de teste)

CronJobs de backup e verificação de restore do banco existiam aqui; saíram
junto com o PostgreSQL.

## Secret
Um **secret** armazena valores sensíveis de configuração como objetos do Kubernetes.

Exemplos:
- URL do banco
- segredo do JWT
- segredo compartilhado do runner

## RBAC
**Role-based access control** limita o que as service accounts podem fazer.

Exemplo:
- o worker do outbox só pode criar/obter/listar jobs no namespace `app`.

---

## 2) Como este projeto usa Kubernetes de ponta a ponta

1. A API recebe a requisição de caso/execução de teste.
2. O worker do outbox reivindica os eventos pendentes.
3. O worker cria um **Job** k6 no namespace `app`.
4. O pod do Job (`testrun-*`) gera carga contra o serviço `load-target`.
5. O callback do runner atualiza execução/resultado no backend.
6. As métricas normalizadas são persistidas em `test_run_metrics`.

Por que isso importa:
- A API permanece responsiva.
- A execução de testes é isolada por run.
- As primitivas do cluster (jobs, services, RBAC, secrets) são usadas como em sistemas reais.

---

## 3) O que cada arquivo YAML faz

## Base
- `ops/k8s/base/00-namespaces.yaml`
  - Cria os namespaces `app` e `tests`. Os Jobs de runner caem em `app`.
- `ops/k8s/base/01-limits.yaml`
  - Requests/limits padrão de CPU/memória por namespace.

## Topologia do cluster
- `ops/kind/kind-config.yaml`
  - Um node de control plane e dois workers. Sem configuração de ingress e sem portas
    publicadas, porque nada é servido do cluster para o host.

Esse é o conjunto completo. Os manifests de aplicação — Deployment/Service/
Ingress do backend, Deployment do worker, RBAC do worker, ConfigMap e Secret da app — foram
removidos quando a aplicação migrou para o Docker Compose. Manifests de deploy para um
ambiente real pertencem ao componente de infraestrutura separado.

## Onde todo o resto roda

| Peça | Roda em |
| --- | --- |
| API, frontend, PostgreSQL, target de carga | Docker Compose |
| Worker do outbox | seu host (precisa de um kubeconfig para despachar Jobs) |
| Jobs de runner k6 | este cluster, namespace `app` |

---


## 4) O que os scripts de shell fazem

Todos os scripts de ops carregam `ops/lib.sh`, que define padrões comuns
(`WORKLOAD_CONTEXT`, `WORKLOAD_CLUSTER_NAME`, `APP_NAMESPACE`), resolve o
gateway do host do kind e fornece o atalho `kube()` para
`kubectl --context "${WORKLOAD_CONTEXT}"`. Sobrescreva qualquer padrão exportando a
variável antes. Execute todos os scripts a partir da raiz do repositório.

## `ops/dev-up.sh`
Propósito: subir todo o ambiente local e executar o worker.

Passos:
1. criar o cluster kind se ausente, e aplicar namespaces e limits
2. construir a imagem do runner k6 e carregá-la no cluster
3. `docker compose up -d --build`
4. aguardar a API reportar-se saudável
5. resolver e imprimir os endereços de gateway do host que os pods de runner usarão
6. executar o worker do outbox em primeiro plano

Defina `SKIP_WORKER=1` para parar depois do passo 5.

## `ops/dev-down.sh`
Propósito: parar o stack do Compose. `--cluster` também deleta o cluster;
`--volumes` também descarta o volume do PostgreSQL.

## `ops/kind/bootstrap-workload.sh`
Propósito: criar o cluster. Idempotente — reexecutar reaproveita um cluster existente.
Verifica que `WORKLOAD_CONTEXT` corresponde ao contexto que o kind realmente criou, de modo que
uma divergência falha de forma explícita em vez de agir no cluster errado.

## `ops/kind/delete-workload.sh`
Propósito: deletar o cluster. Não faz nada se ele não existir.

## `ops/kind/probe-callback.sh`
Propósito: verificar se um endereço do host é alcançável de dentro de um pod do cluster — o que
os pods de runner precisam para fazer POST dos resultados de volta para a API.

## `ops/k8s/setup-cluster-base.sh`
Propósito: aplicar os namespaces `app` e `tests` e os limites de recursos padrão.

## `ops/smoke-test.sh`
Propósito: um único sinal de passa/falha para toda a cadeia. Verifica o cluster, os
serviços do Compose e a saúde da API, e então executa a suíte de integração ponta a ponta.

---


## 5) Comandos mais comuns e o que fazem

## Cluster e contexto
```bash
kubectl config get-contexts
```
Lista todos os contextos kube.

```bash
kubectl config use-context kind-taas-dev
```
Troca o contexto de cluster ativo.

## Cargas de trabalho e saúde
```bash
kubectl --context kind-taas-dev -n app get pods -o wide
```
Mostra status, node, IP e restarts dos pods de runner.

```bash
docker compose ps
```
A API, o frontend, o banco de dados e o target de carga são serviços do Compose, então sua
saúde é verificada ali, e não com kubectl.

## Debug e logs
```bash
kubectl --context kind-taas-dev -n app logs pod/<pod-name>
```
Lê os logs do contêiner.

```bash
kubectl --context kind-taas-dev -n app describe pod <pod-name>
```
Mostra eventos, probes, mounts e detalhes de agendamento.

## Uso de recursos
```bash
docker stats --no-stream breakit-load-target
```
Mostra CPU/memória do target de carga. Ele roda no Compose, então `kubectl top` não o
verá; o `docker stats` reporta CPU como porcentagem de um core, ou seja, 12,5% equivale
a 125 millicores.

```bash
kubectl --context kind-taas-dev top nodes
```
Mostra percentuais de uso em nível de node.

## Jobs
```bash
kubectl --context kind-taas-dev -n app get jobs
```
Lista os jobs de runner de teste.

```bash
kubectl --context kind-taas-dev -n app get pods --sort-by=.metadata.creationTimestamp
```
Encontra rapidamente o pod `testrun-*` mais recente.

## Verificações no banco de dados
O PostgreSQL roda no Docker Compose, não no cluster, então consulte-o diretamente:

```bash
docker compose exec postgres psql -U postgres -d app -c "\dt"
```
Mostra as tabelas do banco.

```bash
npm --workspace backend run migrate:latest
```
Executa as migrações do backend a partir do host contra `DATABASE_URL`. O stack do Compose
também as executa uma vez na inicialização, via o serviço `migrate`.

---

## 6) Labels/selectors usados na prática

A ligação entre objetos do Kubernetes depende de labels:
- pods de runner carregam `app.kubernetes.io/name: test-runner` e
  `breakit/test-run-id: <run id>`
- comandos de monitoramento podem filtrar por qualquer um dos dois

Exemplos:
```bash
kubectl -n app get pods -l app.kubernetes.io/name=test-runner
kubectl -n app get pods -l breakit/test-run-id=<run-id>
```

Essa segunda label é como a suíte de integração encontra o pod de uma execução
específica.

---

## 7) Problemas comuns e diagnóstico rápido

## Pods de runner usam uma imagem desatualizada
Causa: a imagem do runner foi reconstruída no host, mas não recarregada no
cluster; os nodes do kind mantêm seu próprio store do containerd.
Correção:
- reexecutar `./ops/dev-up.sh`, que a reconstrói e recarrega

Mudanças na API ou no frontend não exigem nenhum passo no cluster — são serviços
do Compose (`docker compose up -d --build backend`).

## Migração não aplicada
Causa: as migrações não são executadas automaticamente a cada inicialização.
Correção:
- `npm --workspace backend run migrate:latest` a partir do host

## Eventos do outbox permanecem PENDING
Causa: o worker não está rodando. Ele roda no seu host, não no Compose.
Correção:
- `./ops/dev-up.sh`, ou `npm run worker` isoladamente

## Muitas iterações descartadas no k6
Causa: a taxa de chegada alvo excede a capacidade efetiva (limite de VUs + tempos de resposta + limites do target).
Verifique:
- logs do runner buscando timeouts e avisos de limite de VU
- `test_run_metrics` (`dropped_iterations`, `achieved_rps`, flags)

## Falhas de autenticação no callback
Causa: divergência no segredo compartilhado ou no cálculo da assinatura.
Verifique:
- alinhamento de `RUNNER_SHARED_SECRET`
- logs de verificação de assinatura do callback

---

## 8) Checklist rápido de estudo

- Consigo explicar cluster/node/pod/namespace/job.
- Consigo explicar por que apenas Jobs de runner rodam no cluster, e o que roda fora dele.
- Consigo explicar como o worker do outbox publica jobs k6, e por que ele precisa de um kubeconfig.
- Consigo executar e interpretar `kubectl get`, `logs`, `describe` e `docker compose ps` / `docker stats`.
- Consigo explicar a diferença entre throughput requisitado e alcançado.
- Consigo explicar por que iterações descartadas acontecem em testes por taxa de chegada.
