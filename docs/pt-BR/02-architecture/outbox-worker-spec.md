# Spec: Despacho Exclusivo via Outbox para Kubernetes

## Objetivo
Usar o outbox no Postgres como a única fila durável para o despacho de execuções de teste. Um worker dedicado consulta eventos pendentes do outbox a cada 5 segundos, reivindica-os atomicamente e cria um Job do Kubernetes para o runner k6 no namespace `app`.

O cluster local é o kind, não k3s — veja a
[ADR-005](../03-decisions/ADR-005-kind-over-k3d-for-local-cluster.md). O worker
roda no host em vez de dentro do cluster porque precisa de um kubeconfig — veja a
[ADR-006](../03-decisions/ADR-006-compose-first-local-environment.md).

## Comandos
- API em dev: `bun run dev`
- Worker em dev: `bun run worker:dev`
- Testes: `bun test ./src/tests`
- Typecheck: `bun run typecheck`

## Estrutura do Projeto
- `src/index.ts`: apenas o runtime da API
- `src/worker.ts`: apenas o runtime do despachante do outbox
- `src/application/workers`: lógica de orquestração do worker
- `src/infra/db/repositories`: implementação da reivindicação atômica do outbox
- `src/infra/queue`: adaptadores de fila de saída

## Estratégia de Testes
- Testar unitariamente o comportamento de despacho do worker com repositório em memória e adaptador de fila falso.
- Verificar que retentativas são agendadas para falhas transitórias de criação do Job.
- Manter os testes de caso de uso existentes passando.

## Fronteiras
- Sempre: reivindicar linhas do outbox atomicamente e evitar reivindicações duplicadas.
- Perguntar antes: adicionar brokers não-Postgres para este fluxo.
- Nunca: descartar silenciosamente tipos desconhecidos de evento do outbox.

## Critérios de Sucesso
- A reivindicação do outbox transiciona `PENDING -> PROCESSING` atomicamente.
- O worker consulta a cada 5 segundos e despacha eventos `TEST_RUN_REQUESTED`.
- Falhas transitórias de enfileiramento são retentadas; falhas terminais são marcadas como `FAILED`.
- O Redis é removido do runtime do backend e do stack do compose para este fluxo.
