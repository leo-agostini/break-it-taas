# Visão Geral do Sistema

O que é o Break It TaaS, como suas peças são divididas e com o que foi construído.
A tabela autoritativa de **onde cada peça roda** está em
[`05-operations/local-environment.md`](../05-operations/local-environment.md) —
este documento descreve a forma, aquele descreve os endereços.

## Sobre o Projeto

O Break It TaaS é uma aplicação de test-as-a-service para definir casos de teste de carga, despachar jobs de runner no Kubernetes, atingir uma API alvo e coletar callbacks/resultados assinados do runner.

O desenvolvimento local é um comando: `./ops/dev-up.sh` (ou `make up`).

Quase tudo roda no Docker Compose — a API, o frontend, o PostgreSQL e o target de carga que os testes atingem. Apenas duas coisas vivem fora dele. O **worker do outbox** roda no seu host, porque despacha Jobs do Kubernetes e precisa do seu kubeconfig. Os **Jobs de runner k6** rodam em um cluster [kind](https://kind.sigs.k8s.io/) local, porque despachar Jobs é o que o produto faz; não há fila baseada em Compose para usar como alternativa.

O cluster se chama `taas-dev`, com contexto kubectl `kind-taas-dev`. Ele roda *apenas* Jobs de runner — nada é servido dele para o host, então não precisa de controlador de ingress nem de portas publicadas. O kind substituiu o k3d para que o comportamento de agendamento local preveja o de um cluster gerenciado; veja a [ADR-005](../03-decisions/ADR-005-kind-over-k3d-for-local-cluster.md).

Observe que o CNI padrão do kind (kindnetd) aceita objetos `NetworkPolicy`, mas não os aplica. Não use este cluster para validar isolamento de rede.

O repositório é um npm workspace com as aplicações `backend/` e `frontend/`, além dos scripts `ops/` para fluxos locais de Kubernetes.

## Stack Tecnológica

Frontend:

- React 19
- React Router 7
- Vite
- Tailwind CSS
- Radix UI
- SWR
- Jotai
- Axios

Backend:

- AdonisJS v7 sobre Node.js 24 (monólito modular, veja [`backend-architecture.md`](backend-architecture.md))
- PostgreSQL com Lucid
- VineJS
- Autenticação por sessão (`@adonisjs/auth` + `@adonisjs/session`)
- Japa
- Cliente Kubernetes
- Jobs de runner k6

