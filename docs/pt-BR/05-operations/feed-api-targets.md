# APIs alvo: feed social em quatro linguagens

O Break It precisa de APIs reais para testar. O `http-echo` do Compose só
responde `ok`; ele mostra que o fluxo funciona, mas não diz nada sobre como um
serviço se comporta sob carga.

[`targets/feed-api/`](../../../targets/feed-api/SPEC.md) traz **a mesma API de
feed social implementada quatro vezes**:

| Serviço | Linguagem | Framework | Porta local |
|---|---|---|---|
| `feed-node` | JavaScript (Node 24) | Fastify | 8081 |
| `feed-go` | Go 1.26 | `net/http` | 8082 |
| `feed-python` | Python 3.13 | FastAPI + Uvicorn | 8083 |
| `feed-rust` | Rust | Axum + Tokio | 8084 |

Mesmo contrato (`openapi.yaml`), mesmos dados iniciais, mesmo algoritmo de
feed e mesmo tamanho (1 vCPU, 512 MiB, uma instância). Rodando o mesmo caso de
teste contra cada uma, as diferenças nos relatórios vêm da implementação, não
do teste. A suíte de contrato (`targets/feed-api/contract/`) é o que garante
esse "mesmo comportamento": as quatro precisam passar nela.

## Endpoints e dados

Os dados são gerados por fórmula na subida de cada instância, então IDs fixos
funcionam em qualquer uma das quatro (um step do Break It não reaproveita
valores de uma resposta anterior):

- 1000 usuários (`user1`…`user1000`), cada um seguindo 50 outros;
- 10.000 posts iniciais, 10 por usuário;
- cada autor guarda no máximo 100 posts — um teste de escrita longo não estoura
  a memória.

| Step | O que exercita |
|---|---|
| `GET /health` | quase nada: latência de base e aquecimento |
| `GET /feed?userId=42` | leitura com merge e ordenação de ~1000 posts (CPU) |
| `GET /feed?userId=42&limit=100` | a mesma leitura, com resposta ~5× maior (serialização) |
| `GET /posts/8` | leitura simples por ID |
| `POST /posts` corpo `{"authorId": 500, "text": "hello"}` | escrita com lock e despejo de posts antigos |
| `POST /posts/7/likes` corpo `{"userId": 1}` | escrita mínima, contenção num único post |

O estado é por instância e zera a cada cold start.

## Casos de teste sugeridos

Crie **um caso por serviço** com os mesmos steps e o mesmo perfil, trocando só
a `baseUrl`. Assim os quatro relatórios ficam comparáveis.

| Cenário | Tipo | Steps | O que observar |
|---|---|---|---|
| Leitura | `AVG_LOAD` | `GET /feed?userId=42` | p95/p99 e vazão no platô |
| Escrita | `AVG_LOAD` | `POST /posts` | efeito do lock (Go, Rust) vs. loop único (Node, Python) |
| Misto | `AVG_LOAD` | `GET /feed?userId=42`, `GET /posts/8`, `POST /posts/7/likes` | perfil próximo de uma rede social real (leitura dominante) |
| Ponto de quebra | `BREAKPOINT` | `GET /feed?userId=42` | taxa em que cada implementação começa a falhar |
| Pico | `SPIKE` | `GET /feed?userId=42` | recuperação depois de um salto súbito |

Comece pequeno (ex.: `AVG_LOAD` com 50 req/s por 60 s) e suba até ver
diferença entre as quatro. Python e Node saturam antes de Go e Rust numa vCPU.

## Aquecimento e cold start

Com `min-instances=0`, o primeiro request depois de ~15 min parado espera uma
instância subir. Isso faz parte de um alvo que escala a zero, mas distorce o
começo do teste — e o tempo de subida varia por linguagem.

- `AVG_LOAD` e `STRESS` já começam com rampa (10% e 20% da duração): o cold
  start cai na rampa, e o platô medido roda numa instância aquecida.
- `SMOKE`, `SOAK` e `SPIKE` não têm rampa no começo. Antes deles, rode um
  `SMOKE` curto (10 s, `GET /health`) no mesmo serviço e dispare o teste real
  logo em seguida, dentro da janela em que a instância continua ligada.

## Rodando localmente

```bash
docker compose --profile targets up -d --build
curl http://localhost:8082/feed?userId=42&limit=1
```

Os runners do kind alcançam os quatro pelo gateway da rede do kind:
`http://172.18.0.1:8081` … `:8084`. Para usá-los como alvo com o
`TARGET_ALLOWED_HOSTS` ligado, inclua `172.18.0.1` na lista.

Para verificar as quatro implementações (testes unitários, imagem `amd64`,
suíte de contrato):

```bash
./targets/feed-api/check-all.sh
```

## Publicando na GCP

Passo 9 do [guia de deploy](deploy-gcp.md):
`./targets/feed-api/deploy-cloud-run.sh`. Parados, os quatro serviços não
custam nada; durante um teste, cobra-se 1 vCPU e 512 MiB por segundo de
requisição em andamento, centavos por execução.
