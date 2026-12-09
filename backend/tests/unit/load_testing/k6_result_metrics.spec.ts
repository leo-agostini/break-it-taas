import { test } from '@japa/runner';
import { normalizeK6ResultMetrics } from '#modules/load_testing/domain/k6_result_metrics';
import { TestRunStatus } from '#modules/load_testing/domain/test_run_status';
import {
  LoadMode,
  LoadProfile,
  TimeUnit,
} from '#modules/load_testing/domain/vos/load_profile';
import { Stage } from '#modules/load_testing/domain/vos/stage';

/** The projection only reads the test case's load profile. */
function makeLoadProfile() {
  return LoadProfile.create(LoadMode.CONSTANT, {
    duration: 30,
    targetRate: 1200,
    timeUnit: TimeUnit.SECONDS,
  });
}

test.group('normalizeK6ResultMetrics', () => {
  test('falls back p99 to p95 and rounds numeric fields', ({ expect }) => {
    const projection = normalizeK6ResultMetrics({
      testRunId: crypto.randomUUID(),
      status: TestRunStatus.SUCCEEDED,
      runtimeRef: 'testrun-x',
      completedAt: new Date().toISOString(),
      artifacts: [],
      loadProfile: makeLoadProfile(),
      resultSummary: {
        summary: {
          metrics: {
            http_reqs: { rate: 232.0671333333, count: 4991 },
            dropped_iterations: { count: 31008 },
            http_req_failed: { value: 0.1180743 },
            http_req_duration: { 'p(95)': 3000.4089123, med: 1470.85103 },
            http_req_waiting: { 'p(95)': 3000.788899 },
            vus: { value: 360 },
            vus_max: { value: 360 },
          },
        },
      },
    });

    expect(projection.achievedRps).toBe(232.0671);
    expect(projection.failureRate).toBe(0.118074);
    expect(projection.successRate).toBe(0.881926);
    expect(projection.p95Ms).toBe(3000.4089);
    expect(projection.p99Ms).toBe(3000.4089);
    expect(projection.medianMs).toBe(1470.851);
  });

  test('reads metrics from the nested handleSummary shape as well as the flat one', ({
    expect,
  }) => {
    // --summary-export emits {http_reqs: {rate, count}}; handleSummary emits
    // {http_reqs: {values: {rate, count}}}. Both must project identically.
    const projection = normalizeK6ResultMetrics({
      testRunId: crypto.randomUUID(),
      status: TestRunStatus.SUCCEEDED,
      runtimeRef: 'testrun-nested',
      completedAt: new Date().toISOString(),
      artifacts: [],
      loadProfile: makeLoadProfile(),
      resultSummary: {
        summary: {
          metrics: {
            http_reqs: { values: { rate: 120.5, count: 3600 } },
            http_req_failed: { values: { rate: 0.25 } },
            http_req_duration: { values: { 'p(95)': 812.5, med: 300.25 } },
            dropped_iterations: { values: { count: 12 } },
          },
        },
      },
    });

    expect(projection.achievedRps).toBe(120.5);
    expect(projection.totalRequests).toBe(3600);
    expect(projection.failureRate).toBe(0.25);
    expect(projection.p95Ms).toBe(812.5);
    expect(projection.droppedIterations).toBe(12);
    expect(projection.generatorLimited).toBe(true);
  });

  test('records where a breakpoint run aborted', ({ expect }) => {
    const projection = normalizeK6ResultMetrics({
      testRunId: crypto.randomUUID(),
      status: TestRunStatus.SUCCEEDED,
      runtimeRef: 'testrun-breakpoint',
      completedAt: new Date().toISOString(),
      artifacts: [],
      loadProfile: makeLoadProfile(),
      resultSummary: {
        summary: {
          metrics: {},
          execution: { aborted: true, breakingPointRate: 1487.25 },
        },
      },
    });

    expect(projection.aborted).toBe(true);
    expect(projection.breakingPointRate).toBe(1487.25);
  });

  test('reports a run that held its thresholds as not aborted', ({
    expect,
  }) => {
    const projection = normalizeK6ResultMetrics({
      testRunId: crypto.randomUUID(),
      status: TestRunStatus.SUCCEEDED,
      runtimeRef: 'testrun-ok',
      completedAt: new Date().toISOString(),
      artifacts: [],
      loadProfile: makeLoadProfile(),
      resultSummary: {
        summary: {
          metrics: {},
          execution: { aborted: false, breakingPointRate: null },
        },
      },
    });

    expect(projection.aborted).toBe(false);
    expect(projection.breakingPointRate).toBeUndefined();
  });

  test('reports the requested duration of a RAMP profile in its own time unit', ({
    expect,
  }) => {
    const loadProfile = LoadProfile.create(LoadMode.RAMP, {
      initialRate: 1,
      timeUnit: TimeUnit.MINUTES,
      stages: [
        new Stage({ target: 100, duration: 5 }),
        new Stage({ target: 100, duration: 30 }),
        new Stage({ target: 0, duration: 5 }),
      ],
    });

    const projection = normalizeK6ResultMetrics({
      testRunId: crypto.randomUUID(),
      status: TestRunStatus.SUCCEEDED,
      runtimeRef: 'testrun-ramp',
      completedAt: new Date().toISOString(),
      artifacts: [],
      loadProfile,
      resultSummary: { summary: { metrics: {} } },
    });

    // 40 minutes of stages, not 40 seconds.
    expect(projection.requestedDurationSeconds).toBe(2_400);
  });

  test('reports the peak stage target as the requested rate of a RAMP profile', ({
    expect,
  }) => {
    const loadProfile = LoadProfile.create(LoadMode.RAMP, {
      initialRate: 0,
      timeUnit: TimeUnit.SECONDS,
      stages: [
        new Stage({ target: 3750, duration: 30 }),
        new Stage({ target: 0, duration: 10 }),
      ],
    });

    const projection = normalizeK6ResultMetrics({
      testRunId: crypto.randomUUID(),
      status: TestRunStatus.SUCCEEDED,
      artifacts: [],
      loadProfile,
      resultSummary: { summary: { metrics: {} } },
    });

    expect(projection.requestedRate).toBe(3750);
    expect(projection.requestedVus).toBeUndefined();
  });

  test('reports requested and peak VUs for a VU profile', ({ expect }) => {
    const loadProfile = LoadProfile.create(LoadMode.RAMPING_VUS, {
      startVus: 0,
      timeUnit: TimeUnit.SECONDS,
      stages: [
        new Stage({ target: 200, duration: 30 }),
        new Stage({ target: 0, duration: 10 }),
      ],
    });

    const projection = normalizeK6ResultMetrics({
      testRunId: crypto.randomUUID(),
      status: TestRunStatus.SUCCEEDED,
      artifacts: [],
      loadProfile,
      resultSummary: {
        summary: {
          metrics: { vus: { value: 200 }, vus_max: { value: 200 } },
        },
      },
    });

    expect(projection.requestedRate).toBeUndefined();
    expect(projection.requestedVus).toBe(200);
    expect(projection.peakVus).toBe(200);
    // A VU run always uses its whole pool; that is the plan, not a limit.
    expect(projection.generatorLimited).toBe(false);
  });
});

test.group('normalizeK6ResultMetrics with a warmup window', () => {
  const base = {
    testRunId: crypto.randomUUID(),
    status: TestRunStatus.SUCCEEDED,
    runtimeRef: 'testrun-warmup',
    completedAt: new Date().toISOString(),
    artifacts: [],
    loadProfile: makeLoadProfile(),
  };

  test('prefers the {phase:measure} metrics and recomputes throughput over the measured window', ({
    expect,
  }) => {
    const projection = normalizeK6ResultMetrics({
      ...base,
      resultSummary: {
        summary: {
          execution: { warmupSeconds: 20, measureSeconds: 40 },
          metrics: {
            http_reqs: { values: { rate: 70, count: 4200 } },
            'http_reqs{phase:measure}': { values: { rate: 40, count: 2400 } },
            http_req_failed: { values: { rate: 0.5 } },
            'http_req_failed{phase:measure}': { values: { rate: 0.01 } },
            http_req_duration: { values: { 'p(95)': 900, med: 300 } },
            'http_req_duration{phase:measure}': {
              values: { 'p(95)': 12, 'p(99)': 20, med: 5 },
            },
          },
        },
      },
    });

    expect(projection.achievedRps).toBe(60);
    expect(projection.totalRequests).toBe(2400);
    expect(projection.failureRate).toBe(0.01);
    expect(projection.p95Ms).toBe(12);
    expect(projection.p99Ms).toBe(20);
    expect(projection.medianMs).toBe(5);
  });

  test('falls back to the whole-run metrics when no measured window was exported', ({
    expect,
  }) => {
    const projection = normalizeK6ResultMetrics({
      ...base,
      resultSummary: {
        summary: {
          metrics: {
            http_reqs: { values: { rate: 70, count: 4200 } },
            http_req_duration: { values: { 'p(95)': 900, med: 300 } },
          },
        },
      },
    });

    expect(projection.achievedRps).toBe(70);
    expect(projection.p95Ms).toBe(900);
  });
});
