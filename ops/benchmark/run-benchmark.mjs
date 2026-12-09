#!/usr/bin/env node
// Capacity benchmark for the feed-API targets. See
// docs/pt-BR/05-operations/benchmark-capacidade.md.
//
// For every scenario x language x run it resizes the target container, then
// searches for the highest arrival rate it sustains (search.mjs). Results are
// checkpointed to out/state.jsonl and written to CSV at the end (also on
// Ctrl-C / failure).
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseStats } from './docker-stats.mjs';
import { searchLimit } from './search.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');

const { values: a, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    langs: { type: 'string', default: 'node,go,python,rust' },
    // Target vCPU levels: from..to in steps of `step` (default 1, 2, 3, 4).
    from: { type: 'string', default: '1' },
    to: { type: 'string', default: '4' },
    step: { type: 'string', default: '1' },
    // Reproducibility runs per (language, vCPU level).
    reps: { type: 'string', default: '10' },
    // Whole probe length; the first `warmup` seconds are excluded from metrics.
    duration: { type: 'string', default: '60' },
    warmup: { type: 'string', default: '20' },
    out: { type: 'string', default: join(here, 'out') },
    // Repeats run at backoff x the rate the search found: the search stops at the
    // edge of the CPU band, where noise alone would push some repeats over.
    backoff: { type: 'string', default: '0.95' },
    resume: { type: 'boolean', default: false },
    fresh: { type: 'boolean', default: false },
    'skip-preflight': { type: 'boolean', default: false },
    'api-url': {
      type: 'string',
      default: process.env.BENCH_API_URL ?? 'http://localhost:3001',
    },
  },
});

const LANGS = {
  node: { port: 8081, parallelism: 1 }, // single event loop
  go: { port: 8082, parallelism: Number.POSITIVE_INFINITY },
  python: { port: 8083, parallelism: 1 }, // one uvicorn process
  rust: { port: 8084, parallelism: Number.POSITIVE_INFINITY },
};
// One scenario drives GET and POST in the same iteration (80/20 read/write):
// steps run once per iteration, in order.
const SCENARIO = 'mixed';
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const STEPS = [
  { method: 'GET', path: '/feed?userId=42' },
  { method: 'GET', path: '/feed?userId=42' },
  { method: 'GET', path: '/feed?userId=42' },
  { method: 'GET', path: '/feed?userId=42' },
  { method: 'GET', path: '/feed?userId=42&limit=100' },
  { method: 'GET', path: '/posts/8' },
  { method: 'GET', path: '/posts/8' },
  { method: 'GET', path: '/posts/8' },
  {
    method: 'POST',
    path: '/posts',
    headers: JSON_HEADERS,
    body: { authorId: 500, text: 'hello' },
  },
  {
    method: 'POST',
    path: '/posts/7/likes',
    headers: JSON_HEADERS,
    body: { userId: 1 },
  },
];
const SENDER = { cpuMillicores: 4000, memoryMb: 2048 };
const CLUSTER = process.env.KIND_CLUSTER_NAME ?? 'taas-dev';
// Runner pods land on a worker node; every node is a Docker container, so the
// sender is measured through the node its pod was scheduled on.
const WORKER_NODES = [`${CLUSTER}-worker`, `${CLUSTER}-worker2`];
const KUBE_CONTEXT = process.env.KUBE_CONTEXT ?? `kind-${CLUSTER}`;

function runnerNode(testRunId) {
  const r = sh('kubectl', [
    '--context',
    KUBE_CONTEXT,
    '-n',
    'app',
    'get',
    'pods',
    '-l',
    `breakit/test-run-id=${testRunId}`,
    '-o',
    'jsonpath={.items[0].spec.nodeName}',
  ]);
  return r.stdout.trim() || null;
}
const duration = Number(a.duration);
const warmup = Number(a.warmup);
if (warmup >= duration) throw new Error('--warmup must be < --duration');
const TARGET_MEM_LIMIT_MIB = 512;
const levels = [];
for (let v = Number(a.from); v <= Number(a.to) + 1e-9; v += Number(a.step)) {
  levels.push(Math.round(v * 100) / 100);
}
const reps = Number(a.reps);
mkdirSync(a.out, { recursive: true });
const statePath = join(a.out, 'state.jsonl');

const sh = (cmd, args, env = {}) =>
  spawnSync(cmd, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
const log = (m) =>
  console.error(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

// ── preflight ───────────────────────────────────────────────────────────────
if (!a['skip-preflight']) {
  const ncpu = Number(sh('docker', ['info', '--format', '{{.NCPU}}']).stdout);
  if (ncpu < 8) {
    throw new Error(
      `Docker has ${ncpu} CPUs; need >=8 (4 sender + 4 target; more leaves room for the host). Raise it or pass --skip-preflight.`,
    );
  }
}

// ── API ─────────────────────────────────────────────────────────────────────
const email = process.env.BENCH_EMAIL ?? 'benchmark@example.com';
const password = process.env.BENCH_PASSWORD ?? 'StrongPass!2345';
let cookie = '';
let ownerId = process.env.BENCH_OWNER_ID ?? '';

async function api(path, init = {}) {
  const res = await fetch(`${a['api-url']}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      ...init.headers,
    },
  });
  return res;
}

async function authenticate() {
  const su = await api('/api/users', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Benchmark',
      nickname: `bench-${Date.now()}`,
      email,
      password,
    }),
  });
  if (su.status === 201) ownerId = (await su.json()).id;
  const li = await api('/api/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  if (li.status !== 200)
    throw new Error(
      `Login failed (${li.status}); set BENCH_EMAIL/BENCH_PASSWORD`,
    );
  cookie = li.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  // Login returns the session user, which covers a user from an earlier run.
  ownerId ||= (await li.json()).user?.id ?? '';
  if (!ownerId)
    throw new Error(
      'Unknown owner id; set BENCH_OWNER_ID for an existing user',
    );
}

function gateway() {
  const out = sh('docker', [
    'network',
    'inspect',
    process.env.KIND_NETWORK ?? 'kind',
    '--format',
    '{{range .IPAM.Config}}{{if .Gateway}}{{println .Gateway}}{{end}}{{end}}',
  ]).stdout;
  const gw = out
    .split('\n')
    .map((s) => s.trim())
    .find((s) => /^\d+(\.\d+){3}$/.test(s));
  if (!gw) throw new Error('Cannot resolve the kind gateway');
  return gw;
}

// ── target / sender ─────────────────────────────────────────────────────────
async function resizeTarget(lang, vcpu) {
  const r = sh(
    'docker',
    [
      'compose',
      '--profile',
      'targets',
      'up',
      '-d',
      '--force-recreate',
      `feed-${lang}`,
    ],
    { FEED_CPUS: String(vcpu) },
  );
  if (r.status !== 0) throw new Error(`compose failed: ${r.stderr}`);
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://localhost:${LANGS[lang].port}/health`)).ok)
        break;
    } catch {}
    await sleep(1000);
  }
  await sleep(5000); // warm-up
}

/** One `docker stats` call for several containers: { name: {cpuPct, memMiB, ...} }. */
function statsOf(...containers) {
  const r = sh('docker', [
    'stats',
    '--no-stream',
    '--format',
    '{{.Name}} {{.CPUPerc}} {{.MemUsage}}',
    ...containers,
  ]);
  return parseStats(r.stdout);
}

function oomKilled(container) {
  const r = sh('docker', ['inspect', '-f', '{{.State.OOMKilled}}', container]);
  return r.stdout.trim() === 'true';
}

const mean = (xs) =>
  xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;

async function runProbe({ lang, scenario, vcpu, rate }) {
  const targetName0 = `breakit-feed-${lang}`;
  const body = {
    name: `bench-${scenario}-${lang}-${vcpu}vcpu-${rate}`,
    description: 'capacity benchmark probe',
    ownerType: 'USER',
    ownerId,
    testType: 'AVG_LOAD',
    targetSystem: {
      baseUrl: `http://${gateway()}:${LANGS[lang].port}`,
      environment: 'staging',
    },
    authStrategy: { kind: 'NONE' },
    loadProfile: {
      mode: 'CONSTANT',
      config: {
        duration,
        warmupSeconds: warmup,
        targetRate: rate,
        timeUnit: 'SECONDS',
        vus: { preAllocated: 100, max: 1000 },
      },
    },
    thresholdPolicy: { abortOnFail: false },
    executionPolicy: {
      resourceProfile: 'CUSTOM',
      ...SENDER,
      timeoutSeconds: duration + 90,
    },
    steps: STEPS,
  };
  // Idle load of every candidate sender node, taken before the run starts.
  const base = statsOf(targetName0, ...WORKER_NODES);
  const idle = { tCpu: base[targetName0]?.cpuPct ?? 0 };
  let senderNode = null;
  const created = await api('/api/test-cases', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (created.status !== 201)
    throw new Error(`create failed ${created.status}: ${await created.text()}`);
  const { testRunId } = await created.json();

  const targetName = `breakit-feed-${lang}`;
  const samples = []; // { t, tCpu, tMem, sCpu, sMem }
  const deadline = Date.now() + (duration + 150) * 1000;
  let status = '';
  while (Date.now() < deadline) {
    const run = await (await api(`/api/test-runs/${testRunId}`)).json();
    status = run.status;
    if (status === 'SUCCEEDED' || status === 'FAILED') break;
    if (status === 'RUNNING') {
      senderNode ??= runnerNode(testRunId);
      if (!senderNode) continue;
      const st = statsOf(targetName, senderNode);
      const t = st[targetName];
      const snd = st[senderNode];
      if (t && snd) {
        samples.push({
          t: Date.now(),
          tCpu: t.cpuPct,
          tMem: t.memMiB,
          // The node also runs kubelet/system pods: subtract its idle load.
          sCpu: Math.max(0, snd.cpuPct - (base[senderNode]?.cpuPct ?? 0)),
          sMem: Math.max(0, snd.memMiB - (base[senderNode]?.memMiB ?? 0)),
        });
      }
    } else await sleep(1000);
  }
  const oom = oomKilled(targetName);
  if (status !== 'SUCCEEDED' || oom)
    return {
      testRunId,
      failed: true,
      oomKilled: oom,
      cpuPct: 0,
      errorRate: 1,
      p95Ms: Number.POSITIVE_INFINITY,
      generatorLimited: false,
      achievedRps: 0,
    };

  const rep = await (await api(`/api/test-runs/${testRunId}/report`)).json();
  // Measured window: starts `warmup` s after the load began (first sample
  // where the target leaves its idle CPU; RUNNING can precede k6 starting) and
  // drops the last 10% of the run (teardown).
  const first = samples.findIndex((x) => x.tCpu > idle.tCpu + 10);
  const t0 = (samples[first >= 0 ? first : 0] ?? { t: 0 }).t;
  const inWindow = samples.filter(
    (x) => x.t >= t0 + warmup * 1000 && x.t <= t0 + duration * 0.9 * 1000,
  );
  const win = inWindow.length > 0 ? inWindow : samples.slice(-3);
  const cores = Math.min(vcpu, LANGS[lang].parallelism);
  const senderCpuPct =
    mean(win.map((x) => x.sCpu)) / (SENDER.cpuMillicores / 1000); // docker %: 100 = 1 core
  const senderMemPeak = Math.max(0, ...win.map((x) => x.sMem));
  return {
    testRunId,
    cpuPct: (mean(win.map((x) => x.tCpu)) / (cores * 100)) * 100,
    senderCpuPct,
    targetMemMeanMiB: mean(win.map((x) => x.tMem)),
    targetMemPeakMiB: Math.max(0, ...win.map((x) => x.tMem)),
    senderMemMeanMiB: mean(win.map((x) => x.sMem)),
    senderMemPeakMiB: senderMemPeak,
    windowSamples: inWindow.length,
    errorRate: rep.achieved.failureRate,
    p50Ms: rep.achieved.medianMs,
    p95Ms: rep.achieved.p95Ms,
    p99Ms: rep.achieved.p99Ms,
    achievedRps: rep.achieved.rps,
    droppedIterations: rep.achieved.droppedIterations,
    // A saturated sender (CPU or memory) says nothing about the target.
    generatorLimited:
      rep.flags.generatorLimited ||
      senderCpuPct > 90 ||
      senderMemPeak > SENDER.memoryMb * 0.9,
  };
}

// A probe that never completes (runner stuck, machine asleep, cluster hiccup) says
// nothing about the target, so it is retried instead of being read by the search
// as an overload. A target OOM is a real result and is not retried.
async function runProbeReliably(args, attempts = 3) {
  let p;
  for (let i = 1; i <= attempts; i++) {
    p = await runProbe(args);
    if (!p.failed || p.oomKilled) return p;
    log(
      `  probe at rate=${args.rate} did not complete (attempt ${i}/${attempts})`,
    );
    await sleep(15_000);
  }
  return p;
}

// ── CSV ─────────────────────────────────────────────────────────────────────
const csv = (rows, cols) =>
  `${[
    cols.join(','),
    ...rows.map((r) => cols.map((c) => JSON.stringify(r[c] ?? '')).join(',')),
  ].join('\n')}\n`;

const fix = (v, d = 1) => (typeof v === 'number' ? v.toFixed(d) : v);

const probeColumns = (e, p) => ({
  scenario: e.scenario,
  lang: e.lang,
  vcpu: e.vcpu,
  rate: p.rate,
  achieved_rps: p.achievedRps,
  target_cpu_pct: fix(p.cpuPct),
  sender_cpu_pct: fix(p.senderCpuPct),
  target_mem_mean_mib: fix(p.targetMemMeanMiB),
  target_mem_peak_mib: fix(p.targetMemPeakMiB),
  sender_mem_mean_mib: fix(p.senderMemMeanMiB),
  sender_mem_peak_mib: fix(p.senderMemPeakMiB),
  oom_killed: p.oomKilled ?? false,
  warmup_s: warmup,
  measure_s: duration - warmup,
  p50_ms: p.p50Ms,
  p95_ms: p.p95Ms,
  p99_ms: p.p99Ms,
  error_rate: p.errorRate,
  generator_limited: p.generatorLimited,
  testRunId: p.testRunId,
});

const stats = (xs) => {
  const ok = xs.filter((x) => Number.isFinite(x));
  const m = mean(ok);
  const sd =
    ok.length > 1
      ? Math.sqrt(
          mean(ok.map((x) => (x - m) ** 2)) * (ok.length / (ok.length - 1)),
        )
      : 0;
  return { mean: m, sd, cv: m ? (sd / m) * 100 : 0 };
};

const writeRows = (name, rows) => {
  writeFileSync(
    join(a.out, name),
    csv(rows, Object.keys(rows[0] ?? { scenario: 1 })),
  );
  return `${name} (${rows.length} rows)`;
};

const repeatRate = (entry) =>
  entry.search.final
    ? Math.max(1, Math.floor(entry.search.final.rate * Number(a.backoff)))
    : null;

function writeCalibrationCsv(calibration) {
  const written = [
    // One row per configuration: what the search found and what repeats will use.
    writeRows(
      'calibration.csv',
      calibration.map((e) => ({
        scenario: e.scenario,
        lang: e.lang,
        vcpu: e.vcpu,
        found_iter_rate: e.search.final?.rate,
        repeat_iter_rate: repeatRate(e),
        backoff: a.backoff,
        found_rps: e.search.final?.achievedRps,
        target_cpu_pct: fix(e.search.final?.cpuPct),
        p95_ms: e.search.final?.p95Ms,
        probes: e.search.probes.length,
        converged: e.search.converged,
      })),
    ),
    // Every search probe, with `discarded` for the non-final ones.
    writeRows(
      'search.csv',
      calibration.flatMap((e) =>
        e.search.probes.map((p) => ({
          discarded: p.discarded,
          ...probeColumns(e, p),
        })),
      ),
    ),
  ];
  log(`wrote ${a.out}: ${written.join(', ')}`);
}

function writeRepeatCsv(calibration, runs) {
  const byConfig = (e) =>
    runs.filter((r) => r.lang === e.lang && r.vcpu === e.vcpu);
  const results = runs
    .toSorted(
      (x, y) =>
        x.lang.localeCompare(y.lang) || x.vcpu - y.vcpu || x.rep - y.rep,
    )
    .map((r) => ({ rep: r.rep + 1, ...probeColumns(r, r.probe) }));
  const summary = calibration
    .filter((e) => byConfig(e).length > 0)
    .map((e) => {
      const ps = byConfig(e).map((r) => r.probe);
      const rps = stats(ps.map((p) => p.achievedRps));
      const p95 = stats(ps.map((p) => p.p95Ms));
      const cpu = stats(ps.map((p) => p.cpuPct));
      return {
        scenario: e.scenario,
        lang: e.lang,
        vcpu: e.vcpu,
        found_iter_rate: e.search.final?.rate,
        repeat_iter_rate: repeatRate(e),
        reps: ps.length,
        reps_unhealthy: ps.filter(
          (p) => p.failed || p.generatorLimited || p.errorRate > 0.01,
        ).length,
        rps_mean: fix(rps.mean, 1),
        rps_sd: fix(rps.sd, 1),
        rps_cv_pct: fix(rps.cv, 2),
        p95_ms_mean: fix(p95.mean, 3),
        p95_ms_cv_pct: fix(p95.cv, 2),
        target_cpu_pct_mean: fix(cpu.mean),
        target_cpu_pct_cv_pct: fix(cpu.cv, 2),
      };
    });
  log(
    `wrote ${a.out}: ${writeRows('results.csv', results)}, ${writeRows('summary.csv', summary)}`,
  );
}

// ── state ───────────────────────────────────────────────────────────────────
// calibration.jsonl: one line per (language, vCPU) search.
// runs.jsonl:        one line per reproducibility run.
const command = positionals[0] ?? 'all';
if (!['calibrate', 'repeat', 'all'].includes(command))
  throw new Error('usage: run-benchmark.mjs [calibrate|repeat|all] [options]');
const calibrationPath = join(a.out, 'calibration.jsonl');
const runsPath = join(a.out, 'runs.jsonl');

function loadState(path, phase) {
  if (!existsSync(path)) return [];
  if (a.fresh) {
    writeFileSync(path, '');
    return [];
  }
  if (!a.resume)
    throw new Error(
      `${path} already has ${phase} results. Pass --resume to continue them or --fresh to discard them.`,
    );
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

const readJsonl = (path) =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

const describe = (p) =>
  `cpu=${p.cpuPct?.toFixed(0)}% rps=${p.achievedRps} p95=${p.p95Ms}ms err=${p.errorRate}`;
const langs = a.langs.split(',');
const inScope = (e) => langs.includes(e.lang) && levels.includes(e.vcpu);

// ── phase 1: calibrate ──────────────────────────────────────────────────────
async function calibrate() {
  const calibration = loadState(calibrationPath, 'calibration');
  const done = new Set(calibration.map((e) => `${e.lang}/${e.vcpu}`));
  process.on('SIGINT', () => {
    writeCalibrationCsv(calibration);
    process.exit(130);
  });
  try {
    for (const lang of langs) {
      for (const vcpu of levels) {
        if (done.has(`${lang}/${vcpu}`)) continue;
        log(`calibrate ${lang} @ ${vcpu} vCPU`);
        await resizeTarget(lang, vcpu);
        const search = await searchLimit(async (rate) => {
          const p = await runProbeReliably({
            lang,
            scenario: SCENARIO,
            vcpu,
            rate,
          });
          log(`  search rate=${rate} ${describe(p)}`);
          return p;
        }, 20 * vcpu);
        const entry = { scenario: SCENARIO, lang, vcpu, search };
        calibration.push(entry);
        appendFileSync(calibrationPath, `${JSON.stringify(entry)}\n`);
        if (!search.final)
          log(`  no healthy rate found for ${lang} @ ${vcpu} vCPU`);
      }
    }
  } finally {
    writeCalibrationCsv(calibration);
  }
}

// ── phase 2: repeat ─────────────────────────────────────────────────────────
async function repeat() {
  const calibration = readJsonl(calibrationPath).filter(inScope);
  const configs = calibration.filter((e) => e.search.final);
  if (configs.length === 0)
    throw new Error(
      `No usable calibration in ${calibrationPath}; run "calibrate" first.`,
    );
  const runs = loadState(runsPath, 'repeat');
  const done = new Set(runs.map((r) => `${r.lang}/${r.vcpu}/${r.rep}`));
  process.on('SIGINT', () => {
    writeRepeatCsv(calibration, runs);
    process.exit(130);
  });
  try {
    // Interleaved: repetition 1 of every config, then repetition 2, ... so
    // drift on the machine cannot line up with a single configuration.
    for (let rep = 0; rep < reps; rep++) {
      for (const e of configs) {
        if (done.has(`${e.lang}/${e.vcpu}/${rep}`)) continue;
        const rate = repeatRate(e);
        log(
          `repeat ${rep + 1}/${reps} ${e.lang} @ ${e.vcpu} vCPU, rate=${rate}`,
        );
        await resizeTarget(e.lang, e.vcpu); // fresh container: state resets
        const probe = {
          ...(await runProbeReliably({
            lang: e.lang,
            scenario: e.scenario,
            vcpu: e.vcpu,
            rate,
          })),
          rate,
        };
        log(`  ${describe(probe)}`);
        const run = {
          scenario: e.scenario,
          lang: e.lang,
          vcpu: e.vcpu,
          rep,
          probe,
        };
        runs.push(run);
        appendFileSync(runsPath, `${JSON.stringify(run)}\n`);
      }
    }
  } finally {
    writeRepeatCsv(calibration, runs);
  }
}

// ── main ────────────────────────────────────────────────────────────────────
await authenticate();
if (command === 'calibrate' || command === 'all') await calibrate();
if (command === 'repeat' || command === 'all') await repeat();
