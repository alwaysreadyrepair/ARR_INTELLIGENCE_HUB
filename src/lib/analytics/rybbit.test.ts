import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { getRepositories } from '../../repositories/index.ts';
import { decodeSnapshot } from '../snapshots.ts';

const sample = {
  version: 1,
  takenAt: '2026-12-08T14:00:00Z',
  coverage: { start: '2026-12-07T01:53:23Z', end: '2026-12-08T14:00:00Z' },
  attribution: [
    { landingPage: '/services/heating-replacement', channel: 'Organic Search', bookingSessions: 2, contactSessions: 1 },
    { landingPage: null, channel: null, bookingSessions: 0, contactSessions: 1 }
  ]
};

test('loads Rybbit attribution from its own snapshot, including unknown page and channel', async () => {
  const reads: string[] = [];
  const repos = getRepositories({ RYBBIT_DATA_SOURCE: 'snapshot' }, async (kind) => {
    reads.push(kind);
    return sample;
  });
  assert.deepEqual(await repos.rybbit(), sample);
  assert.deepEqual(reads, ['rybbit']);
});

test('distinguishes a missing snapshot from a successful window with no confirmed outcomes', async () => {
  const env = { RYBBIT_DATA_SOURCE: 'snapshot' };
  assert.equal(await getRepositories(env, async () => null).rybbit(), null);
  const empty = { ...sample, attribution: [] };
  assert.deepEqual(await getRepositories(env, async () => empty).rybbit(), empty);
});

test('rejects Rybbit rows containing visitor fields, query parameters, or negative counts', () => {
  for (const row of [
    { ...sample.attribution[0], userId: 'fixture' },
    { ...sample.attribution[0], landingPage: '/contact-us?email=fixture' },
    { ...sample.attribution[0], bookingSessions: -1 }
  ]) {
    assert.throws(() => decodeSnapshot('rybbit', JSON.stringify({ ...sample, attribution: [row] })), /rybbit snapshot/i);
  }
});

test('rejects Rybbit coverage after refresh or before its start', () => {
  for (const end of ['2026-12-07T01:00:00Z', '2026-12-09T14:00:00Z']) {
    assert.throws(() => decodeSnapshot('rybbit', JSON.stringify({ ...sample, coverage: { ...sample.coverage, end } })), /rybbit snapshot/i);
  }
});
