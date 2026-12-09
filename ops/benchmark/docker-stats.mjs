// Parsing of `docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}'`.

const UNIT_MIB = {
  B: 1 / 1024 / 1024,
  KB: 1000 / 1024 / 1024,
  KIB: 1 / 1024,
  MB: 1000 ** 2 / 1024 ** 2,
  MIB: 1,
  GB: 1000 ** 3 / 1024 ** 2,
  GIB: 1024,
};

/** '12.5MiB' | '1.2GiB' | '900kB' -> MiB, or null. */
export function parseSizeMiB(text) {
  const m = /^\s*([\d.]+)\s*([A-Za-z]+)\s*$/.exec(text ?? '');
  const unit = m && UNIT_MIB[m[2].toUpperCase()];
  return m && unit !== undefined ? Number(m[1]) * unit : null;
}

/** One line -> { name, cpuPct (100 = one core), memMiB, memLimitMiB } or null. */
export function parseStatsLine(line) {
  const m = /^(\S+)\s+([\d.]+)%\s+(\S+)\s*\/\s*(\S+)\s*$/.exec(line.trim());
  if (!m) return null;
  const memMiB = parseSizeMiB(m[3]);
  const memLimitMiB = parseSizeMiB(m[4]);
  if (memMiB === null || memLimitMiB === null) return null;
  return { name: m[1], cpuPct: Number(m[2]), memMiB, memLimitMiB };
}

/** Whole `docker stats` output -> { [containerName]: sample }. */
export function parseStats(output) {
  const out = {};
  for (const line of output.split('\n')) {
    const s = line.trim() ? parseStatsLine(line) : null;
    if (s) out[s.name] = s;
  }
  return out;
}
