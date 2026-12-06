import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNapervillePermitReader, normalizeDuPagePin } from './naperville-permits.ts';

const env = { SNAPSHOT_BUCKET: 'fixture', SNAPSHOT_ENVIRONMENT: 'staging' };
const release = '20261206T170000000000Z';
const dataAsOf = '2026-12-06T17:00:00Z';
const manifest = JSON.stringify({ version: 1, release, dataAsOf, prefixes: ['074'], issuedSince: '2021-10-21' });

test('accepts exact ten-digit DuPage parcel numbers and preserves leading zeros', () => {
  assert.equal(normalizeDuPagePin('07-42-100-005'), '0742100005');
  assert.equal(normalizeDuPagePin('07421000050000'), null);
  assert.equal(normalizeDuPagePin('742100005'), null);
});

test('uses only the published Naperville parcel keys and keeps empty histories distinct', async () => {
  const expectedShard = `staging/permits/naperville/releases/${release}/074.json`;
  const read = createNapervillePermitReader(env, async (key) => {
    if (key === 'staging/permits/naperville/current.json') return manifest;
    assert.equal(key, expectedShard);
    return JSON.stringify({
      '0742100005': [{ id: 'N-1', number: 'N-1', issuedOn: '2026-05-01', description: 'Furnace replacement', kind: 'hvac' }],
      '0742100006': []
    });
  });
  const result = await read('0742100005');
  assert.equal(result?.issuedSince, '2021-10-21');
  assert.equal(result?.permits[0]?.source.source, 'naperville-permits');
  assert.equal(result?.permits[0]?.kind, 'hvac');
  assert.deepEqual((await read('0742100006'))?.permits, []);
  assert.equal((await read('0742100007'))?.covered, false);
  assert.equal((await read('1752100007'))?.covered, false);

  const unavailable = createNapervillePermitReader(env, async () => null);
  assert.equal(await unavailable('0742100005'), null);
});

test('reads a bounded municipal archive using exact published PINs', async () => {
  const { createPermitSnapshotReader } = await import('./permit-snapshot.ts');
  const reader = createPermitSnapshotReader(env, {
    path: 'lombard', source: 'lombard-permits', label: 'Village of Lombard permit archive',
    pin: /^\d{10}$/, requirePublishedParcel: true
  }, async (key) => key.endsWith('current.json')
    ? JSON.stringify({ version: 1, release, dataAsOf, prefixes: ['074'], issuedSince: '2017-01-02', issuedThrough: '2021-05-28' })
    : '{"0742100005":[]}');
  assert.equal((await reader('0742100005'))?.issuedThrough, '2021-05-28');
  assert.equal((await reader('0742100006'))?.covered, false);
});
