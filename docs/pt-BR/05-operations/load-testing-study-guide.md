# Guia de Estudo de Teste de Carga (Break-It TAAS)

## 1. Por que um Cluster Kubernetes Local

Por que precisávamos de um:
- Precisávamos de um ambiente realista de orquestração de contêineres.
- Queríamos validar o comportamento fila -> job -> callback dentro do cluster.
- É viável e prático para um trabalho final e para cenários de VPS baratos.

O projeto originalmente usava **k3d** (k3s em Docker), uma distribuição leve
que troca fidelidade por velocidade. Agora usa o **kind**, que roda Kubernetes
upstream via kubeadm — os mesmos componentes que um cluster gerenciado roda — de modo que um
Job que é agendado localmente é evidência de que será agendado em produção. Veja a
[ADR-005](../03-decisions/ADR-005-kind-over-k3d-for-local-cluster.md).

Neste projeto, usamos:
- cluster **kind** `taas-dev` (contexto kubectl `kind-taas-dev`)
- Um único **cluster de workload** onde backend, worker, jobs de runner e serviço alvo rodam
- Primitivas do Kubernetes: Deployments, Services, Ingress, Jobs, Secrets, RBAC

---

## 2. Arquitetura que Construímos

Fluxo de alto nível:
1. O usuário cria um caso de teste pela API.
2. A API cria uma execução de teste e grava um evento no outbox.
3. O worker do outbox (no seu host) publica um Job do Kubernetes para o runner k6.
4. O pod do runner executa o teste de carga contra a API alvo, alcançando-a através
   do gateway de host da rede do kind, já que o alvo roda no Compose.
5. O runner envia um callback assinado para o endpoint interno do backend.
6. O backend persiste o status da execução e o resultado bruto.
7. O backend projeta métricas normalizadas em um read model CQRS (`test_run_metrics`).

Por que esta arquitetura:
- Desacopla o tempo de resposta da API do tempo de execução do teste.
- Suporta retentativas e resiliência via padrão outbox.
- Corresponde a sistemas reais, em que a execução é assíncrona e distribuída.

---

## 3. Objetos Centrais do Kubernetes Utilizados

O cluster roda um único tipo de carga de trabalho. Todo o resto migrou para o Docker Compose e
para o host — veja a
[ADR-006](../03-decisions/ADR-006-compose-first-local-environment.md).

### Job
Usado para a execução única do k6:
- pods de runner `testrun-*`, no namespace `app`

Por quê:
- Cada execução de teste é uma unidade isolada com ciclo de vida claro: roda
  uma vez, reporta, e seu pod é recuperado (`ttlSecondsAfterFinished`).
- `backoffLimit: 0` e `activeDeadlineSeconds` significam que uma execução falha de forma explícita e
  no tempo certo, em vez de retentar silenciosamente.

### Namespace e LimitRange
`app` abriga os Jobs de runner; `tests` é reservado. O LimitRange fornece requests e
limits padrão para que um Job sem recursos explícitos não possa inanir o node.

### O que deliberadamente não é usado

| Objeto | Por que não |
| --- | --- |
| Deployment | Nenhuma carga de longa duração no cluster. A API, o worker e o target de carga rodam fora dele. |
| Service | Nada chama para dentro do cluster. Os pods de runner só fazem chamadas de saída. |
| Ingress | Nada para rotear, então nenhum controlador é instalado. |
| Secret | A configuração do runner é passada no env do Job, assinada com HMAC. |
| RBAC | O worker roda no seu host com o seu kubeconfig, não como uma ServiceAccount dentro do cluster. |

Uma revisão anterior usava todos esses objetos. Se você precisar falar sobre eles, esse
histórico é a parte interessante: foram removidos porque a carga de trabalho que
sustentavam saiu do cluster, não porque deixaram de ser boa prática.

---

## 4. Comandos Comuns (e Por Quê)

### Cluster / Pods
```bash
kubectl --context kind-taas-dev -n app get pods -o wide
```
Por quê: verificar saúde dos pods, alocação em nodes, IPs.

```bash
docker compose ps
```
Por quê: a API, o target do worker, o banco de dados e o target de carga são serviços do Compose —
confirme que estão saudáveis antes de testar.

### Logs / Debug
```bash
kubectl --context kind-taas-dev -n app logs pod/<runner-pod-name>
```
Por quê: inspecionar o comportamento do k6, avisos de timeout, limites de VU.

```bash
kubectl --context kind-taas-dev -n app get pods --sort-by=.metadata.creationTimestamp
```
Por quê: encontrar rapidamente o pod testrun mais recente.

### Monitoramento de Recursos
```bash
docker stats --no-stream breakit-load-target
```
Por quê: observar a pressão de CPU/memória do alvo durante o teste. O target de carga roda no
Compose, então `kubectl top` não o verá. O `docker stats` reporta CPU como
porcentagem de um core: 12,5% equivale a 125 millicores.

```bash
kubectl --context kind-taas-dev top nodes
```
Por quê: garantir que os recursos em nível de node não estejam globalmente esgotados.

### Verificação no Banco de Dados
```bash
docker compose exec postgres psql -U postgres -d app -c "select * from test_run_metrics order by updated_at desc limit 1;"
```
Por quê: verificar que a projeção CQRS normalizada foi persistida corretamente.

### Script de Ambiente
```bash
./ops/dev-up.sh
```
Por quê: um caminho reproduzível de um checkout limpo até um ambiente rodando —
cluster, imagem do runner, stack do Compose e o worker do outbox.

---

## 5. Conceitos de k6 que Aplicamos

### Executores por taxa de chegada
- `constant-arrival-rate`
- `ramping-arrival-rate`

Por quê:
- Modelam melhor a intenção de throughput (metas no estilo RPS) do que laços de VU+sleep.

### Envelope de VUs (`preAllocatedVUs` e `maxVUs`)
Por quê:
- Impede crescimento irrestrito de memória e OOM.
- Controla a segurança do gerador de carga em infraestrutura barata.

### Iterações descartadas
Significado:
- Iterações agendadas que não puderam ser iniciadas em tempo (sem VUs livres / backpressure).

Por que importa:
- Mostra a lacuna entre throughput requisitado e alcançado.

### Timeout de requisição
Por quê:
- Impede que VUs fiquem pendurados por muito tempo sob saturação.
- Mas um timeout agressivo pode aumentar as requisições falhas.

---

## 6. Principais Lições das Nossas Execuções

1. **Taxa requisitada != taxa alcançada**
- Exemplo: requisitar 3000/s pode render cerca de 1000/s alcançados quando o sistema satura.

2. **Muitas iterações descartadas são esperadas sob pressão**
- Especialmente com limite de VU + tempos de resposta longos.

3. **Gargalo no alvo e gargalo no gerador ambos importam**
- Aumentamos os limites do alvo em 5x (20m -> 100m de CPU), o throughput subiu, mas ainda houve descartes por causa dos limites gerais.

4. **Sucesso de ciclo de vida não é sucesso de performance**
- Uma execução pode estar `SUCCEEDED` enquanto as métricas de qualidade mostram degradação.

5. **Normalização é essencial**
- O JSON bruto do k6 é detalhado, mas difícil de consumir.
- O read model CQRS entrega métricas centradas no usuário.

---

## 7. Métricas CQRS que Normalizamos

Armazenadas em `test_run_metrics`:
- requisitado: taxa, unidade de tempo, duração
- alcançado: rps, total de requisições, iterações descartadas
- qualidade: taxa de falha, taxa de sucesso, p95/p99/mediana
- flags: `generator_limited`, `timeouts_detected`

Por quê:
- Consultas mais rápidas e UX mais clara do que parsear um JSON de artefato grande a cada requisição.

---

## 8. Padrões Comuns de Troubleshooting

### "Execução travada em RUNNING"
Verifique:
- status do pod de runner (`OOMKilled`, `Completed`, `Error`)
- rota/logs do callback
- eventos de divergência de assinatura HMAC

### "RPS alcançado baixo"
Verifique:
- iterações descartadas
- limite de VU atingido
- timeouts de requisição
- saturação de CPU e pressão de memória no alvo

### "Campos de métrica ausentes (ex.: p99)"
Correção:
- definir `summaryTrendStats` explicitamente nas opções do k6.

---

## 9. Pontos Práticos para a Defesa

- Por que kind em vez de k3d:
  - Kubernetes upstream, então o comportamento de agendamento local prevê a produção.
- Por que um Job por execução:
  - isolamento, rastreabilidade, clareza de ciclo de vida.
- Por que callback com HMAC:
  - autenticidade/integridade para atualizações internas de conclusão.
- Por que projeção CQRS:
  - performance de leitura centrada no usuário e relatórios estáveis.
- Por que "melhor esforço + métricas transparentes":
  - realista para ambientes de VPS restritos.

---

## 10. Próximas Melhorias Sugeridas

- Adicionar job de backfill de resultados brutos antigos para `test_run_metrics`.
- Adicionar opção de política `strict_delivery` para os usuários.
- Adicionar comparações por endpoint/UI entre requisitado e alcançado, com badges de qualidade.
- Adicionar execução noturna de integração no CI para detecção de regressões.
