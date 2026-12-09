# Capacity benchmark of the target APIs

Generates the sample data for the paper: for each scenario, language, and target CPU
size, the **maximum load the target sustains**. It is an external script
(`ops/benchmark/`) that uses the Break It API; no backend change.

## Matrix

- **A single scenario, with `GET` and `POST` in the same iteration** (80/20):
  5 × `GET /feed` (one with `limit=100`), 3 × `GET /posts/8`, `POST /posts`, and
  `POST /posts/7/likes`.
- **Languages**: node, go, python, rust (`targets/feed-api/`).
- **Target vCPU levels**: 1, 2, 3, and 4 vCPU (4 levels; `--from/--to/--step`).
  Maximum of 4 vCPU on the target and 4 on the sender.
- **Two phases**: (1) `calibrate` does **one search** for the limit per language ×
  level (16 searches, ~110 probes, ~2 h); you check the result in
  `calibration.csv` before spending the rest. (2) `repeat` runs the test **10
  times** (`--reps`) per language × level at the calibrated rate × `--backoff`
  (default 0.95), **interleaving** the configurations (repetition 1 of all, then
  2, ...) so that machine drift does not coincide with a single configuration. The
  target is recreated before every run (clean state). That is 160 probes (~3 h).
- **Sender**: k6 runner with 4 vCPU and 2 GiB (`resourceProfile: CUSTOM`, 4000m /
  2048Mi). **Target**: Compose container with 512 MiB and `FEED_CPUS` vCPU.

## Limit search

For each run, the arrival rate (iterations/s) is tested in **60 s probes: 20 s of
warm-up + 40 s measured**:

1. Target CPU **< 70 %** and healthy → double the rate and **discard** the probe.
2. CPU **> 95 %**, errors > 1 %, p95 > 500 ms, or a saturated sender → past the
   limit; the increment is now **halved** (bisection between the last good rate and
   the one that blew up).
3. Stop when a healthy probe lands between 85 % and 95 % CPU, or the interval is
   < 5 % (max 12 probes).

Latency, errors, and throughput come only from the measured window (the runner tags
requests with `phase:warmup|measure`; `warmupSeconds` field of the `CONSTANT`
profile). `dropped_iterations` still comes from the whole run. CPU and memory are
sampled by `docker stats` after the warm-up (without the last 10 %), with CPU
normalized by the cores the language can use: Node and Python run a single-threaded
process, so they use `min(vCPU, 1)` (0–100 % of one core); Go and Rust use all the
vCPUs. The sender is considered saturated above 90 % CPU — that probe does not
measure the target.

## Running

Prerequisites: `make up`, Docker with **≥ 8 CPUs** (4 sender + 4 target; more than
that gives the host headroom) and `TARGET_ALLOWED_HOSTS` including `172.18.0.1`.
Rebuild and load the runner image (`ops/dev-up.sh`) after touching
`ops/k6-runner/`.

```bash
node --test ops/benchmark/*.test.mjs   # search and docker stats parser, no cluster
node ops/benchmark/run-benchmark.mjs calibrate           # phase 1
node ops/benchmark/run-benchmark.mjs repeat              # phase 2 (uses calibration.jsonl)
node ops/benchmark/run-benchmark.mjs                     # both, in sequence
node ops/benchmark/run-benchmark.mjs --langs go --from 1 --to 1 --reps 2   # rehearsal
```

Options: `--langs`, `--from/--to/--step`, `--reps`, `--backoff`, `--duration`,
`--warmup`, `--out`. If results already exist in the output directory, the script
refuses to continue: use `--resume` (continue) or `--fresh` (discard). To
recalibrate just one configuration, remove its line from `calibration.jsonl` (or
edit the rate) and run `calibrate --resume`. Variables: `BENCH_EMAIL`,
`BENCH_PASSWORD`, `BENCH_OWNER_ID`, `BENCH_API_URL`.

## Output

In `ops/benchmark/out/` (CSVs written at the end of each phase and on Ctrl-C):

- `calibration.csv` — per language × level: the rate found, the rate the
  repetitions will use (× backoff), rps, CPU, p95, number of probes.
- `search.csv` — all the search probes, with the `discarded` column.
- `results.csv` — one row per repetition: achieved rps, CPU and memory (mean and
  peak) of the target and the sender, p50/p95/p99, errors. A target OOM counts as
  "past the limit"; sender memory > 90 % of 2 GiB flags the probe as sender-limited.
- `summary.csv` — per language × level: mean, standard deviation, and coefficient
  of variation (%) of the 10 repetitions (rps, p95, CPU) and how many came out
  unhealthy.
- `calibration.jsonl`, `runs.jsonl` — checkpoints for `--resume`.

After the run, two scripts post-process the CSVs:

```bash
node ops/benchmark/postprocess.mjs   # results_enriched.csv + summary_final.csv
node ops/benchmark/consolidar.mjs    # resultados_consolidados.csv + dicionario_colunas.csv
```

- `postprocess.mjs` adds the dropped-iteration share (a repetition with under 0.5 %
  dropped counts as healthy) and a `limit_reason` per configuration: `target` (target
  CPU saturated), `sender` (the load generator saturated first, so the figure is only
  a lower bound of the target's capacity), or `inconclusive`.
- `consolidar.mjs` joins calibration, results, and the limit reason in a single
  Portuguese CSV (`;` separator, decimal comma, UTF-8 with BOM, for Excel), with a
  data dictionary explaining every column.

## Threats to validity

Sender and target share the same machine; the CPU pre-check reduces, but does not
eliminate, the interference. Record the hardware in the paper.
