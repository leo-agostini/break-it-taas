// Pure capacity search: finds the highest arrival rate a target sustains.
//
// Grow phase: while the target CPU is under-used, double the rate and discard
// the previous probe as non-final. The first overshoot brackets the limit;
// from then on the added amount is halved (bisection) until a probe lands in
// the target CPU band or the bracket is narrower than `precision`.
// `probe(rate)` is injected so the logic is testable without a cluster.

export const DEFAULTS = {
  underCpu: 70, // below this (healthy) => double
  okCpuMin: 85, // healthy and within [okCpuMin, overCpu] => converged
  overCpu: 95, // above this => too much
  maxErrorRate: 0.01,
  maxP95Ms: 500,
  precision: 0.05, // stop when (hi - lo) < precision * lo
  maxProbes: 12,
  minRate: 1,
  maxRate: 100_000,
};

export function isHealthy(r, t = DEFAULTS) {
  return (
    !r.generatorLimited &&
    r.errorRate <= t.maxErrorRate &&
    r.p95Ms <= t.maxP95Ms
  );
}

/** 'under' | 'mid' | 'ok' | 'over' */
export function classify(r, t = DEFAULTS) {
  if (!isHealthy(r, t) || r.cpuPct > t.overCpu) return 'over';
  if (r.cpuPct < t.underCpu) return 'under';
  if (r.cpuPct < t.okCpuMin) return 'mid';
  return 'ok';
}

export async function searchLimit(probe, startRate, opts = {}) {
  const t = { ...DEFAULTS, ...opts };
  const probes = [];
  let lo = null; // highest healthy probe so far
  let hi = null; // lowest rate known to be too much
  let rate = Math.max(t.minRate, Math.round(startRate));
  let final = null;

  const record = (r) => {
    probes.push(r);
    return r;
  };

  for (let i = 0; i < t.maxProbes; i++) {
    const r = record({ ...(await probe(rate)), rate, discarded: true });
    const kind = classify(r, t);

    if (kind === 'ok') {
      final = r;
      break;
    }
    if (kind === 'over') {
      hi = rate;
    } else if (!lo || r.rate > lo.rate) {
      lo = r;
    }

    if (hi === null) {
      // still no overshoot: double when idle, +25% when already warm
      const next = kind === 'under' ? rate * 2 : rate * 1.25;
      if (next > t.maxRate) break;
      rate = Math.round(next);
    } else if (lo === null) {
      // overshot before any healthy probe: halve downwards
      if (rate <= t.minRate) break;
      rate = Math.max(t.minRate, Math.floor(rate / 2));
      hi = rate * 2;
    } else {
      if (hi - lo.rate < t.precision * lo.rate) break;
      rate = Math.round((lo.rate + hi) / 2);
    }
  }

  const best =
    final ??
    probes
      .filter((p) => isHealthy(p, t) && p.cpuPct <= t.overCpu)
      .sort((a, b) => b.rate - a.rate)[0] ??
    null;

  if (best) best.discarded = false;
  return { final: best, probes, converged: final !== null };
}
