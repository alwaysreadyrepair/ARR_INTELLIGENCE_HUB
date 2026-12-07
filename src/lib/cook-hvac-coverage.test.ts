import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cookHvacScope, readCookHvacCoverage } from './cook-hvac-coverage.ts';
import { readGlobalFilters } from './filters.ts';

const release = '20261205T202957247125Z';
const permitDataAsOf = '2026-11-15T16:08:28+00:00';
const propertySnapshotAt = '2026-12-07T09:00:35.911955+00:00';
const root = 'production/permits/cook';
const env = { SNAPSHOT_BUCKET: 'production-fixture', SNAPSHOT_ENVIRONMENT: 'production' };
const total = { homes: 125025, eligibleHomes: 125025, matchedHomes: 2651, datedHvacPermits: 2949 };
const orland = { homes: 46365, eligibleHomes: 46365, matchedHomes: 1291, datedHvacPermits: 1360 };
const report = { version: 1, permitRelease: release, permitDataAsOf, propertySnapshotAt, total, byTerritory: { 'cook-orland': orland } };

const read = async (key: string) => {
  if (key === root + '/current.json') return JSON.stringify({ version: 1, release, dataAsOf: permitDataAsOf });
  assert.equal(key, root + '/releases/' + release + '/service-area-hvac.json');
  return JSON.stringify(report);
};

test('Cook HVAC totals use matched homes and the eligible Cook denominator', async () => {
  const result = await readCookHvacCoverage(env, async () => propertySnapshotAt, read);
  assert.equal(result?.permitDataAsOf, permitDataAsOf);
  assert.deepEqual(cookHvacScope(result), total);
  assert.deepEqual(cookHvacScope(result, { territory: 'cook-orland', source: 'cook-assessor' }), orland);
  assert.equal(cookHvacScope(result, { territory: 'dupage-lombard' }), null);
  assert.equal(cookHvacScope(result, { source: 'will-assessor' }), null);
});

test('Cook HVAC totals are unavailable after the underlying property snapshot changes', async () => {
  assert.equal(await readCookHvacCoverage(env, async () => '2026-12-08T09:00:35.000Z', read), null);
  assert.equal(await readCookHvacCoverage(env, async () => '2026-12-07T09:00:35.911956+00:00', read), null);
});

test('non-string permit dates are rejected before the report is rendered', async () => {
  const malformed = async (key: string) => key === root + '/current.json'
    ? JSON.stringify({ version: 1, release, dataAsOf: 2026 })
    : JSON.stringify({ ...report, permitDataAsOf: 2026 });
  assert.equal(await readCookHvacCoverage(env, async () => propertySnapshotAt, malformed), null);
});

test('permit date labels require the published ISO format', async () => {
  const dataAsOf = 'Mon, 07 Dec 2026 00:00:00 GMT';
  const malformed = async (key: string) => key === root + '/current.json'
    ? JSON.stringify({ version: 1, release, dataAsOf })
    : JSON.stringify({ ...report, permitDataAsOf: dataAsOf });
  assert.equal(await readCookHvacCoverage(env, async () => propertySnapshotAt, malformed), null);
});

test('production township IDs select the corresponding Cook permit count', async () => {
  const result = await readCookHvacCoverage(env, async () => propertySnapshotAt, read);
  const selected = readGlobalFilters(new URL('https://hub.example/?territory=cook-orland'));
  assert.deepEqual(cookHvacScope(result, selected), orland);
});
