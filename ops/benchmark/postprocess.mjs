#!/usr/bin/env node
// Enriches the benchmark CSVs with dropped-iteration share and a limit_reason per config.
// Usage: node ops/benchmark/postprocess.mjs [outDir]
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2] ?? new URL('./out', import.meta.url).pathname
const DROP_OK_PCT = 0.5 // under this share of dropped iterations a repeat counts as healthy
const DURATION = 60

const parseCsv = (path) => {
  const [head, ...rows] = readFileSync(path, 'utf8').trim().split('\n')
  const cols = head.split(',')
  return rows.map((line) => {
    const cells = line.split(',').map((c) => c.replace(/^"|"$/g, ''))
    return Object.fromEntries(cols.map((c, i) => [c, cells[i]]))
  })
}
const toCsv = (rows) => {
  const cols = Object.keys(rows[0])
  return [cols.join(','), ...rows.map((r) => cols.map((c) => r[c]).join(','))].join('\n') + '\n'
}
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length
const sd = (xs) => Math.sqrt(mean(xs.map((x) => (x - mean(xs)) ** 2)))

const runs = readFileSync(join(dir, 'runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const dropped = new Map(
  runs.map((r) => [`${r.lang}/${r.vcpu}/${r.rep + 1}`, r.probe.droppedIterations ?? 0]),
)

const results = parseCsv(join(dir, 'results.csv')).map((r) => {
  const d = dropped.get(`${r.lang}/${r.vcpu}/${r.rep}`) ?? 0
  const pct = (d / (Number(r.rate) * DURATION)) * 100
  const senderBound =
    pct > DROP_OK_PCT || Number(r.sender_cpu_pct) > 90 || Number(r.sender_mem_peak_mib) > 0.9 * 2048
  return { ...r, dropped_iterations: d, dropped_pct: pct.toFixed(3), sender_bound: senderBound }
})
writeFileSync(join(dir, 'results_enriched.csv'), toCsv(results))

const calib = parseCsv(join(dir, 'calibration.csv'))
const summary = calib.map((c) => {
  const rs = results.filter((r) => r.lang === c.lang && r.vcpu === c.vcpu)
  const rps = rs.map((r) => Number(r.achieved_rps))
  const p95 = rs.map((r) => Number(r.p95_ms))
  const cpu = rs.map((r) => Number(r.target_cpu_pct))
  const cpuMean = mean(cpu)
  const converged = c.converged === 'true'
  const reason =
    converged && Number(c.target_cpu_pct) >= 85 ? 'target' : cpuMean < 70 ? 'sender' : 'inconclusive'
  return {
    lang: c.lang,
    vcpu: c.vcpu,
    limit_reason: reason,
    converged,
    repeat_iter_rate: c.repeat_iter_rate,
    reps: rs.length,
    reps_sender_bound: rs.filter((r) => r.sender_bound).length,
    dropped_pct_mean: mean(rs.map((r) => Number(r.dropped_pct))).toFixed(3),
    rps_mean: mean(rps).toFixed(1),
    rps_cv_pct: ((sd(rps) / mean(rps)) * 100).toFixed(2),
    p95_ms_mean: mean(p95).toFixed(3),
    p95_ms_cv_pct: ((sd(p95) / mean(p95)) * 100).toFixed(2),
    target_cpu_pct_mean: cpuMean.toFixed(1),
    target_mem_peak_mib_max: Math.max(...rs.map((r) => Number(r.target_mem_peak_mib))).toFixed(1),
    sender_cpu_pct_mean: mean(rs.map((r) => Number(r.sender_cpu_pct))).toFixed(1),
    sender_mem_peak_mib_max: Math.max(...rs.map((r) => Number(r.sender_mem_peak_mib))).toFixed(1),
    oom_kills: rs.filter((r) => r.oom_killed === 'true').length,
  }
})
writeFileSync(join(dir, 'summary_final.csv'), toCsv(summary))
console.log(`wrote results_enriched.csv (${results.length}) and summary_final.csv (${summary.length}) in ${dir}`)
