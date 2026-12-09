import { loadProfileDurationSeconds } from '#modules/load_testing/domain/load_profile_duration';
import {
  LoadMode,
  type LoadProfile,
  isRateMode,
} from '#modules/load_testing/domain/vos/load_profile';
import type { UUID } from '#modules/shared/domain/types';
import type { TestRunStatus } from './test_run_status.js';

/**
 * The normalized, engine-agnostic view of a finished run's metrics: what was
 * requested versus what the load generator actually achieved.
 */
export interface TestRunMetricsProjection {
  testRunId: UUID;
  status: string;
  runtimeRef?: string;
  completedAt?: string;
  /** Peak arrival rate a rate-mode profile asked for. */
  requestedRate?: number;
  requestedTimeUnit?: string;
  /** Peak VU count a VU-mode profile asked for. */
  requestedVus?: number;
  requestedDurationSeconds?: number;
  achievedRps?: number;
  /** Largest VU pool k6 actually ran with. */
  peakVus?: number;
  totalRequests?: number;
  droppedIterations?: number;
  failureRate?: number;
  successRate?: number;
  p95Ms?: number;
  p99Ms?: number;
  medianMs?: number;
  generatorLimited: boolean;
  timeoutsDetected: boolean;
  /** The run was stopped early by a breached abortOnFail threshold. */
  aborted: boolean;
  /** Arrival rate reached at the abort — a BREAKPOINT run's headline result. */
  breakingPointRate?: number;
}

const asRecord = (value: unknown): Record<string, unknown> => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
};

const asNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
};

const roundNumber = (
  value: number | undefined,
  decimals: number,
): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const readMetric = (
  metrics: Record<string, unknown>,
  metricName: string,
): Record<string, unknown> => {
  return asRecord(metrics[metricName]);
};

const MEASURE_TAG = '{phase:measure}';

/** The warmup-free variant of a metric when the runner exported one. */
const measuredName = (
  metrics: Record<string, unknown>,
  metricName: string,
): string => {
  const tagged = `${metricName}${MEASURE_TAG}`;
  return tagged in metrics ? tagged : metricName;
};

const getMetricValue = (
  metrics: Record<string, unknown>,
  metricName: string,
  field: string,
): number | undefined => {
  const metric = readMetric(metrics, metricName);
  // k6 reports the same metric two ways: --summary-export flattens the fields
  // onto the metric, handleSummary nests them under `values`. Accept both so
  // the projection does not depend on which writer produced the summary.
  const nested = asNumber(asRecord(metric.values)[field]);
  if (typeof nested === 'number') return nested;
  return asNumber(metric[field]);
};

const getMetricPercentile = (
  metrics: Record<string, unknown>,
  metricName: string,
  percentile: string,
): number | undefined => {
  const metric = readMetric(metrics, metricName);
  const nestedValues = asRecord(metric.values);
  const nested = asNumber(nestedValues[percentile]);
  if (typeof nested === 'number') return nested;
  return asNumber(metric[percentile]);
};

const pickFirstNumber = (
  ...values: Array<number | undefined>
): number | undefined => {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
};

const toRequestedDurationSeconds = (
  loadProfile: LoadProfile<LoadMode>,
): number | undefined => {
  const seconds = loadProfileDurationSeconds(loadProfile);
  return seconds > 0 ? seconds : undefined;
};

/** The highest load a profile reaches: its constant level or its top stage. */
const peakOf = (base: unknown, stages: unknown): number | undefined => {
  const targets = (Array.isArray(stages) ? stages : []).map((stage) =>
    asNumber((stage as { target?: unknown }).target),
  );
  const values = [asNumber(base), ...targets].filter(
    (value): value is number => typeof value === 'number',
  );
  return values.length > 0 ? Math.max(...values) : undefined;
};

const requestedLoad = (
  loadProfile: LoadProfile<LoadMode>,
): { requestedRate?: number; requestedVus?: number } => {
  const config = loadProfile.config as Record<string, unknown>;
  switch (loadProfile.mode) {
    case LoadMode.CONSTANT:
      return { requestedRate: asNumber(config.targetRate) };
    case LoadMode.RAMP:
      return { requestedRate: peakOf(config.initialRate, config.stages) };
    case LoadMode.CONSTANT_VUS:
      return { requestedVus: asNumber(config.vus) };
    case LoadMode.RAMPING_VUS:
      return { requestedVus: peakOf(config.startVus, config.stages) };
    default:
      return {};
  }
};

export const normalizeK6ResultMetrics = (args: {
  testRunId: UUID;
  status: TestRunStatus;
  runtimeRef?: string;
  completedAt?: string;
  artifacts: string[];
  resultSummary: Record<string, unknown>;
  loadProfile: LoadProfile<LoadMode>;
}): TestRunMetricsProjection => {
  const summary = asRecord(args.resultSummary.summary);
  const metrics = asRecord(summary.metrics);
  // Written by the runner's handleSummary alongside k6's own metrics.
  const execution = asRecord(summary.execution);

  const loadConfig = args.loadProfile.config as Record<string, unknown>;
  const { requestedRate, requestedVus } = requestedLoad(args.loadProfile);
  const requestedTimeUnit = String(loadConfig.timeUnit ?? 'SECONDS');

  // With a warmup the runner tags requests by phase and exports the measured
  // window as `<metric>{phase:measure}`. Prefer it so warmup requests do not
  // skew latency, errors or throughput; runs without a warmup use the plain
  // metrics exactly as before.
  const reqsName = measuredName(metrics, 'http_reqs');
  const durationName = measuredName(metrics, 'http_req_duration');
  const failedName = measuredName(metrics, 'http_req_failed');
  const waitingName = measuredName(metrics, 'http_req_waiting');
  const measureSeconds = asNumber(execution.measureSeconds);
  const measuredCount = getMetricValue(metrics, reqsName, 'count');

  // k6 divides a tagged counter by the whole test duration, so under a warmup
  // the throughput is recomputed over the measured window.
  const achievedRps =
    reqsName !== 'http_reqs' &&
    typeof measuredCount === 'number' &&
    typeof measureSeconds === 'number' &&
    measureSeconds > 0
      ? measuredCount / measureSeconds
      : getMetricValue(metrics, reqsName, 'rate');
  const totalRequests = measuredCount;
  const droppedIterations = getMetricValue(
    metrics,
    'dropped_iterations',
    'count',
  );
  // Flat exports name this field `value`; the nested handleSummary shape calls
  // the same number `rate`.
  const failureRate = pickFirstNumber(
    getMetricValue(metrics, failedName, 'value'),
    getMetricValue(metrics, failedName, 'rate'),
  );
  const successRate =
    typeof failureRate === 'number'
      ? Math.max(0, Math.min(1, 1 - failureRate))
      : undefined;
  const p95Ms = pickFirstNumber(
    getMetricPercentile(metrics, durationName, 'p(95)'),
    getMetricPercentile(metrics, durationName, 'p(90)'),
    getMetricPercentile(metrics, durationName, 'med'),
  );
  const p99Ms = pickFirstNumber(
    getMetricPercentile(metrics, durationName, 'p(99)'),
    getMetricPercentile(metrics, durationName, 'p(95)'),
    getMetricValue(metrics, durationName, 'max'),
  );
  const medianMs = pickFirstNumber(
    getMetricPercentile(metrics, durationName, 'med'),
    getMetricPercentile(metrics, durationName, 'p(90)'),
  );
  const waitingP95Ms = getMetricPercentile(metrics, waitingName, 'p(95)');
  const vusCurrent = getMetricValue(metrics, 'vus', 'value');
  const vusMax = getMetricValue(metrics, 'vus_max', 'value');

  // Only an arrival-rate run can fall short of its load for lack of VUs. A VU
  // run always uses its whole pool, so vus == vus_max there is the plan, not
  // a limit.
  const generatorLimited =
    isRateMode(args.loadProfile.mode) &&
    ((typeof droppedIterations === 'number' && droppedIterations > 0) ||
      (typeof vusCurrent === 'number' &&
        typeof vusMax === 'number' &&
        vusCurrent >= vusMax));

  return {
    testRunId: args.testRunId,
    status: args.status,
    runtimeRef: args.runtimeRef,
    completedAt: args.completedAt,
    requestedRate,
    requestedTimeUnit,
    requestedVus,
    requestedDurationSeconds: toRequestedDurationSeconds(args.loadProfile),
    achievedRps: roundNumber(achievedRps, 4),
    peakVus: roundNumber(vusMax, 0),
    totalRequests,
    droppedIterations,
    failureRate: roundNumber(failureRate, 6),
    successRate: roundNumber(successRate, 6),
    p95Ms: roundNumber(p95Ms, 4),
    p99Ms: roundNumber(p99Ms, 4),
    medianMs: roundNumber(medianMs, 4),
    generatorLimited,
    timeoutsDetected: typeof waitingP95Ms === 'number' && waitingP95Ms >= 2900,
    aborted: execution.aborted === true,
    breakingPointRate: roundNumber(asNumber(execution.breakingPointRate), 4),
  };
};
