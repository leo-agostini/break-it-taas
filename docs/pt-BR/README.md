# Documentação do Projeto

> Leia em: **Português** · [English](../en/README.md)

Base documental do trabalho final. Esta é a árvore **canônica**: edite aqui
primeiro e sincronize a tradução em [`../en/`](../en/README.md) no mesmo pull
request.

## 00-context — problema e contexto

- [`00-context/problem-statement.md`](00-context/problem-statement.md) — dor, objetivo do sistema e escopo atual

## 01-product — requisitos

- [`01-product/requirements-catalog.md`](01-product/requirements-catalog.md) — catálogo baseline completo (RF01–RF15, RNF01–RNF15)
- [`01-product/functional-requirements.md`](01-product/functional-requirements.md) — requisitos funcionais e estado de cobertura
- [`01-product/non-functional-requirements.md`](01-product/non-functional-requirements.md) — requisitos não funcionais e metas mensuráveis

## 02-architecture — arquitetura

- [`02-architecture/system-overview.md`](02-architecture/system-overview.md) — o que é o sistema, como as peças se dividem e a stack
- [`02-architecture/backend-architecture.md`](02-architecture/backend-architecture.md) — monólito modular MVC em AdonisJS com núcleo de domínio isolado
- [`02-architecture/frontend-architecture.md`](02-architecture/frontend-architecture.md) — arquitetura feature-based/vertical slice do frontend
- [`02-architecture/domain-boundaries.md`](02-architecture/domain-boundaries.md) — fronteira entre domínio e HTTP
- [`02-architecture/hmac-explained.md`](02-architecture/hmac-explained.md) — HMAC aplicado ao callback do runner
- [`02-architecture/outbox-worker-spec.md`](02-architecture/outbox-worker-spec.md) — spec do worker do outbox

## 03-decisions — ADRs e tradeoffs

- [`03-decisions/ADR-001-transactional-outbox.md`](03-decisions/ADR-001-transactional-outbox.md) — outbox transacional para despacho de `TestRun`
- [`03-decisions/ADR-002-domain-model-independent-from-k6.md`](03-decisions/ADR-002-domain-model-independent-from-k6.md) — modelo de domínio independente de k6
- [`03-decisions/ADR-003-error-boundary-and-http-mapping.md`](03-decisions/ADR-003-error-boundary-and-http-mapping.md) — fronteira de erros entre domínio e HTTP
- [`03-decisions/ADR-004-cross-domain-httponly-cookie-auth.md`](03-decisions/ADR-004-cross-domain-httponly-cookie-auth.md) — autenticação com cookies httpOnly entre domínios públicos independentes (substituído pelo ADR-008)
- [`03-decisions/ADR-005-kind-over-k3d-for-local-cluster.md`](03-decisions/ADR-005-kind-over-k3d-for-local-cluster.md) — kind em vez de k3d para o cluster local
- [`03-decisions/ADR-006-compose-first-local-environment.md`](03-decisions/ADR-006-compose-first-local-environment.md) — ambiente local via Docker Compose, cluster só para Jobs
- [`03-decisions/ADR-007-adonis-modular-monolith.md`](03-decisions/ADR-007-adonis-modular-monolith.md) — backend como monólito modular MVC em AdonisJS, com núcleo de domínio isolado
- [`03-decisions/ADR-008-session-auth.md`](03-decisions/ADR-008-session-auth.md) — autenticação por sessão do AdonisJS
- [`03-decisions/ADR-009-observability-collected-outside-cluster.md`](03-decisions/ADR-009-observability-collected-outside-cluster.md) — observabilidade coletada de fora do cluster, Faro no frontend
- [`03-decisions/ADR-010-gcp-deployment-topology.md`](03-decisions/ADR-010-gcp-deployment-topology.md) — topologia de deploy na GCP (Autopilot + Cloud Run + Cloud SQL) e cookie de sessão no domínio pai

## 04-quality — qualidade e rastreabilidade

- [`04-quality/quality-gates.md`](04-quality/quality-gates.md) — gates locais (Husky) e de CI (GitHub Actions)
- [`04-quality/traceability-matrix.md`](04-quality/traceability-matrix.md) — matriz requisito → implementação → evidência

## 05-operations — operação local e em nuvem

- [`05-operations/local-environment.md`](05-operations/local-environment.md) — pré-requisitos, instalação, subir o stack e rodar as peças manualmente
- [`05-operations/scripts-reference.md`](05-operations/scripts-reference.md) — todo script de `ops/` e de pacote, com pré-requisitos
- [`05-operations/testing-and-troubleshooting.md`](05-operations/testing-and-troubleshooting.md) — suítes de teste e diagnóstico de falhas
- [`05-operations/kubernetes-basics.md`](05-operations/kubernetes-basics.md) — fundamentos de Kubernetes focados no projeto
- [`05-operations/load-testing-study-guide.md`](05-operations/load-testing-study-guide.md) — guia de estudo de teste de carga e k6
- [`05-operations/observability.md`](05-operations/observability.md) — como ligar a observabilidade local e o que cada dashboard mostra
- [`05-operations/deploy-gcp.md`](05-operations/deploy-gcp.md) — deploy passo a passo na GCP (GKE Autopilot para os runners, Cloud Run, Cloud SQL)
- [`05-operations/feed-api-targets.md`](05-operations/feed-api-targets.md) — APIs alvo de feed social em JavaScript, Go, Python e Rust, e casos de teste sugeridos
- [`05-operations/benchmark-capacidade.md`](05-operations/benchmark-capacidade.md) — benchmark que busca o limite de carga de cada alvo por linguagem e vCPU, com saída em CSV

## Material neutro de idioma

- [`../assets/`](../assets/) — diagramas e imagens compartilhados

## Recursos de IA

Instruções para agentes de IA estão no [`CLAUDE.md`](../../CLAUDE.md) e no
[`AGENTS.md`](../../AGENTS.md) da raiz do repositório (em inglês), que
referenciam as skills em [`.claude/skills/`](../../.claude/skills/).
