import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSizeMiB, parseStats, parseStatsLine } from './docker-stats.mjs';

test('parses sizes in every docker unit', () => {
  assert.equal(parseSizeMiB('12.5MiB'), 12.5);
  assert.equal(parseSizeMiB('1.5GiB'), 1536);
  assert.equal(parseSizeMiB('1024KiB'), 1);
  assert.ok(Math.abs(parseSizeMiB('1MB') - 0.9537) < 1e-3);
  assert.equal(parseSizeMiB('junk'), null);
});

test('parses a stats line', () => {
  assert.deepEqual(parseStatsLine('breakit-feed-go 312.45% 40.2MiB / 512MiB'), {
    name: 'breakit-feed-go',
    cpuPct: 312.45,
    memMiB: 40.2,
    memLimitMiB: 512,
  });
  assert.equal(parseStatsLine('garbage'), null);
});

test('parses several containers', () => {
  const out = parseStats(
    'a 1.0% 10MiB / 512MiB\ntaas-dev-control-plane 250% 1.2GiB / 7.7GiB\n',
  );
  assert.equal(out['taas-dev-control-plane'].memMiB, 1228.8);
  assert.equal(out.a.cpuPct, 1);
});
