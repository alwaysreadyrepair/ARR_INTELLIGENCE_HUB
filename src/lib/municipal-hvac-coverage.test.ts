import assert from 'node:assert/strict';
import test from 'node:test';
import { municipalHvacScope, municipalHvacSelection, readMunicipalHvacCoverage } from './municipal-hvac-coverage.ts';

const release = '20261206T182812580073Z';
const dataAsOf = '2026-12-06T18:28:12.580073+00:00';
const propertySnapshotAt = '2026-12-07T09:00:35.911955+00:00';
const env = { SNAPSHOT_BUCKET: 'snapshots', SNAPSHOT_ENVIRONMENT: 'production' };
const root = 'production/permits/lombard';
const total = { homes: 120, eligibleHomes: 100, matchedHomes: 19, datedHvacPermits: 21 };
const report = { version: 1, permitRelease: release, permitDataAsOf: dataAsOf, propertySnapshotAt,
  issuedSince: '2017-01-18', issuedThrough: '2021-06-01', total, byTerritory: { 'dupage-lombard': total } };

function reader(summary: unknown = report, pointer: unknown = { version: 1, release, dataAsOf, issuedSince: report.issuedSince, issuedThrough: report.issuedThrough }) {
  return async (key: string) => key === `${root}/current.json` ? JSON.stringify(pointer) :
    key === `${root}/releases/${release}/service-area-hvac.json` ? JSON.stringify(summary) : null;
}

test('uses the matching release and exact property snapshot for a municipal count', async () => {
  const actual = await readMunicipalHvacCoverage(env, 'lombard', propertySnapshotAt, reader());
  assert.deepEqual(municipalHvacScope(actual, {}), total);
  assert.deepEqual(municipalHvacScope(actual, { source: 'dupage-assessor', territory: 'dupage-lombard' }), total);
  assert.equal(municipalHvacScope(actual, { source: 'will-assessor' }), null);
  assert.equal(municipalHvacScope(actual, { territory: 'dupage-naperville' }), null);
  assert.equal(await readMunicipalHvacCoverage(env, 'lombard', propertySnapshotAt.replace('955', '956'), reader()), null);
});

test('rejects invalid count bounds and an archive date different from its source', async () => {
  for (const summary of [
    { ...report, issuedThrough: '2026-12-06' },
    { ...report, total: { ...total, matchedHomes: 101 } },
    { ...report, byTerritory: { 'dupage-lombard': { ...total, datedHvacPermits: 18 } } },
    { ...report, issuedSince: '2017-02-31' }
  ]) {
    assert.equal(await readMunicipalHvacCoverage(env, 'lombard', propertySnapshotAt, reader(summary)), null);
  }
});

test('keeps a verified zero distinct from parcels outside the municipal count', async () => {
  const empty = { ...total, matchedHomes: 0, datedHvacPermits: 0 };
  const actual = await readMunicipalHvacCoverage(env, 'lombard', propertySnapshotAt,
    reader({ ...report, total: empty, byTerritory: { 'dupage-lombard': empty } }));
  assert.deepEqual(municipalHvacScope(actual, {}), empty);
  assert.equal(municipalHvacScope(actual, { territory: 'dupage-naperville' }), null);
});

test('only shows issuers that overlap the filters and exposes the Will coverage gap', () => {
  assert.deepEqual(municipalHvacSelection({}), { feeds: ['naperville', 'lombard'], showWill: true });
  assert.deepEqual(municipalHvacSelection({ territory: 'dupage-lombard' }), { feeds: ['lombard'], showWill: false });
  assert.deepEqual(municipalHvacSelection({ source: 'will-assessor' }), { feeds: [], showWill: true });
  assert.deepEqual(municipalHvacSelection({ source: 'cook-assessor', territory: 'dupage-lombard' }), { feeds: [], showWill: false });
});
