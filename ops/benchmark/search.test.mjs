import assert from 'node:assert/strict';
import test from 'node:test';
import { searchLimit } from './search.mjs';

// Fake target: CPU grows linearly, saturates at `limit` iterations/s.
const fake = (limit) => async (rate) => ({
  cpuPct: Math.min(120, (rate / limit) * 95),
  errorRate: rate > limit * 1.1 ? 0.2 : 0,
  p95Ms: rate > limit * 1.1 ? 900 : 20,
  generatorLimited: false,
  achievedRps: Math.min(rate, limit),
});

test('doubles while idle, then bisects to the CPU band', async () => {
  const { final, probes, converged } = await searchLimit(fake(1000), 50);
  assert.ok(converged);
  assert.ok(final.rate > 850 && final.rate <= 1050, `rate ${final.rate}`);
  assert.deepEqual(
    probes.slice(0, 3).map((p) => p.rate),
    [50, 100, 200],
  );
  assert.equal(probes.filter((p) => !p.discarded).length, 1);
});

test('halves downwards when the first probe already overshoots', async () => {
  const { final } = await searchLimit(fake(100), 1000);
  assert.ok(final && final.rate <= 105);
});

test('generatorLimited counts as overshoot', async () => {
  const probe = async (rate) => ({
    cpuPct: 30,
    errorRate: 0,
    p95Ms: 10,
    achievedRps: rate,
    generatorLimited: rate > 400,
  });
  const { final } = await searchLimit(probe, 100);
  assert.ok(final.rate <= 400);
});
