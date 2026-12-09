# Benchmark de capacidade das APIs alvo

Gera os dados de exemplo do artigo: para cada cenário, linguagem e tamanho de
CPU do alvo, a **maior carga que o alvo sustenta**. É um script externo
(`ops/benchmark/`) que usa a API do Break It; nenhuma mudança no backend.

## Matriz

- **Cenário único, com `GET` e `POST` na mesma iteração** (80/20): 5 × `GET /feed`
  (uma com `limit=100`), 3 × `GET /posts/8`, `POST /posts` e `POST /posts/7/likes`.
- **Linguagens**: node, go, python, rust (`targets/feed-api/`).
- **Níveis de vCPU do alvo**: 1, 2, 3 e 4 vCPU (4 níveis;
  `--from/--to/--step`). Máximo de 4 vCPU no alvo e 4 no gerador.
- **Duas fases**: (1) `calibrate` faz **uma busca** do limite por linguagem ×
  nível (16 buscas, ~110 sondas, ~2 h); você confere o resultado em
  `calibration.csv` antes de gastar o resto. (2) `repeat` roda o teste **10
  vezes** (`--reps`) por linguagem × nível na taxa calibrada × `--backoff`
  (padrão 0,95), **intercalando** as configurações (repetição 1 de todas, depois
  a 2, ...) para que a deriva da máquina não coincida com uma única
  configuração. O alvo é recriado antes de cada execução (estado limpo). São 160
  sondas (~3 h).
- **Gerador (sender)**: runner k6 com 4 vCPU e 2 GiB (`resourceProfile: CUSTOM`,
  4000m / 2048Mi). **Alvo**: contêiner Compose com 512 MiB e `FEED_CPUS` vCPU.

## Busca do limite

Por execução, a taxa de chegada (iterações/s) é testada em sondas de **60 s: 20 s de aquecimento + 40 s medidos**:

1. CPU do alvo **< 70 %** e saudável → dobra a taxa e **descarta** a sonda.
2. CPU **> 95 %**, erros > 1 %, p95 > 500 ms ou gerador saturado → passou do
   limite; o acréscimo passa a ser **dividido ao meio** (bisseção entre a última
   taxa boa e a que estourou).
3. Para quando uma sonda saudável fica entre 85 % e 95 % de CPU, ou o intervalo
   fica < 5 % (máx. 12 sondas).

Latência, erros e vazão vêm só da janela medida (o runner marca as requisições com `phase:warmup|measure`; campo `warmupSeconds` do perfil `CONSTANT`). `dropped_iterations` continua da execução inteira. CPU e memória são amostradas pelo `docker stats` depois do aquecimento (sem os últimos 10 %), com a CPU normalizada pelos
núcleos que a linguagem consegue usar: Node e Python rodam um processo
single-thread, então usam `min(vCPU, 1)` (0–100 % de um núcleo); Go e Rust usam todos os vCPU. O
gerador é considerado saturado acima de 90 % de CPU — essa sonda não mede o
alvo.

## Rodando

Pré-requisitos: `make up`, Docker com **≥ 8 CPUs** (4 gerador + 4 alvo; mais que
isso dá folga ao host) e `TARGET_ALLOWED_HOSTS` incluindo `172.18.0.1`.
Reconstrua e carregue a imagem do runner (`ops/dev-up.sh`) depois de mexer em
`ops/k6-runner/`.

```bash
node --test ops/benchmark/*.test.mjs   # busca e parser do docker stats, sem cluster
node ops/benchmark/run-benchmark.mjs calibrate           # fase 1
node ops/benchmark/run-benchmark.mjs repeat              # fase 2 (usa calibration.jsonl)
node ops/benchmark/run-benchmark.mjs                     # as duas, em sequência
node ops/benchmark/run-benchmark.mjs --langs go --from 1 --to 1 --reps 2   # ensaio
```

Opções: `--langs`, `--from/--to/--step`, `--reps`, `--backoff`, `--duration`,
`--warmup`, `--out`. Se já houver resultados no diretório de saída o script
recusa continuar: use `--resume` (continua) ou `--fresh` (descarta). Para
recalibrar só uma configuração, remova a linha dela de `calibration.jsonl`
(ou edite a taxa) e rode `calibrate --resume`. Variáveis: `BENCH_EMAIL`,
`BENCH_PASSWORD`, `BENCH_OWNER_ID`, `BENCH_API_URL`.

## Saída

Em `ops/benchmark/out/` (CSVs escritos ao fim de cada fase e em Ctrl-C):

- `calibration.csv` — por linguagem × nível: taxa encontrada, taxa que as
  repetições usarão (× backoff), rps, CPU, p95, nº de sondas.
- `search.csv` — todas as sondas da busca, com a coluna `discarded`.
- `results.csv` — uma linha por repetição: rps atingido, CPU e memória (média e
  pico) do alvo e do gerador, p50/p95/p99, erros. OOM do alvo conta como
  "passou do limite"; memória do gerador > 90 % de 2 GiB marca a sonda como
  limitada pelo gerador.
- `summary.csv` — por linguagem × nível: média, desvio e coeficiente de
  variação (%) das 10 repetições (rps, p95, CPU) e quantas saíram não saudáveis.
- `calibration.jsonl`, `runs.jsonl` — checkpoints para `--resume`.

Depois da execução, dois scripts pós-processam os CSVs:

```bash
node ops/benchmark/postprocess.mjs   # results_enriched.csv + summary_final.csv
node ops/benchmark/consolidar.mjs    # resultados_consolidados.csv + dicionario_colunas.csv
```

- `postprocess.mjs` acrescenta a fração de iterações descartadas (repetição com
  menos de 0,5 % descartado conta como saudável) e um `limit_reason` por
  configuração: `target` (a CPU do alvo saturou), `sender` (o gerador de carga
  saturou antes, então o valor é só um limite inferior da capacidade do alvo) ou
  `inconclusive`.
- `consolidar.mjs` junta calibração, resultados e o fator limitante num único CSV
  em português (separador `;`, vírgula decimal, UTF-8 com BOM, para o Excel), com um
  dicionário que explica cada coluna.

## Ameaças à validade

Gerador e alvo dividem a mesma máquina; a pré-checagem de CPUs reduz, mas não
elimina, a interferência. Registre o hardware no artigo.
