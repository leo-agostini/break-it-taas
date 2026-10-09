# Testes e Troubleshooting

Como executar as suítes unitária, de qualidade e ponta a ponta, e como diagnosticar as
falhas que elas revelam. O diagnóstico em nível de cluster está em
[`kubernetes-basics.md`](kubernetes-basics.md).

## Testes

Testes do backend:

```bash
npm --workspace backend run test
```

Verificações de qualidade do backend:

```bash
npm --workspace backend run lint
npm --workspace backend run typecheck
npm --workspace backend run build
```

Verificações de qualidade da raiz:

```bash
npm run lint
npm run typecheck
npm run build
```

Integração ponta a ponta. Suba o stack em um terminal:

```bash
./ops/dev-up.sh
```

Então, em outro:

```bash
npm run smoke              # verificações de preflight, depois o fluxo completo
npm run test:integration   # apenas o fluxo
```

A suíte percorre a cadeia real: faz cadastro pela API, cria um caso de
teste, aguarda o worker despachar um Job, aguarda o pod k6 atingir o
target de carga e fazer POST do seu callback assinado, e garante uma linha em `results` no
PostgreSQL. O worker precisa estar rodando, ou os eventos do outbox simplesmente permanecem `PENDING`.

Troubleshooting:

- `ConnectionRefused localhost:5432`: o PostgreSQL do Compose não está rodando. Inicie-o com `docker compose up -d postgres`.
- O callback do runner não consegue conectar: o `RUNNER_CALLBACK_BASE_URL` não é alcançável a partir dos pods de runner. Diagnostique com `bash ops/kind/probe-callback.sh`. Observe que o gateway de rede do kind normalmente é `172.18.0.1`, não o `172.17.0.1` que o k3d usava.
- Eventos do outbox permanecem `PENDING`: o worker não está rodando. Ele roda no seu host, não no Compose — inicie-o com `./ops/dev-up.sh`, ou com `npm run worker` isoladamente.
- Uma execução permanece `RUNNING`: o job de runner provavelmente terminou, mas seu callback não chegou à API.
- `KUBERNETES_CONTEXT is required` ou `not found in kubeconfig`: o worker se recusa a adivinhar um cluster. Defina `KUBERNETES_CONTEXT=kind-taas-dev` no `backend/.env` e confirme que o cluster existe com `kubectl config get-contexts`.
- `ErrImagePull` nos pods de runner: a imagem do runner foi construída, mas não carregada no kind. Reexecute `./ops/dev-up.sh`, que a reconstrói e recarrega.
- A execução do k6 reporta erros de conexão contra o alvo: os pods de runner alcançam o target de carga através do gateway do host, não por `localhost`. Confirme que o alvo está no ar com `docker compose ps load-target` e que a porta 8080 está publicada.
- Erros de certificado autoassinado do Kubernetes: use o contexto atual do kubeconfig e o código atual do backend; o caminho do cliente Kubernetes é escrito para o kubeconfig ativo ou para a configuração in-cluster.

