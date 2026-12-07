import assert from 'node:assert/strict';
import test from 'node:test';
import { willCountyHvacScope } from './will-county-hvac.ts';

const propertySnapshotAt = '2026-12-07T09:00:35.911955+00:00';

test('shows the verified county subtotal with the active ZIPs and date range', () => {
  const count = willCountyHvacScope({}, propertySnapshotAt);
  assert.deepEqual(count, {
    zips: ['60423', '60448', '60491'], matchedHomes: 103, datedHvacPermits: 107,
    issuedSince: '2010-03-04', issuedThrough: '2026-11-23'
  });
});

test('scopes each Will territory and excludes a mismatched source or property snapshot', () => {
  assert.equal(willCountyHvacScope({ source: 'will-assessor', territory: 'will-frankfort' }, propertySnapshotAt)?.datedHvacPermits, 105);
  assert.equal(willCountyHvacScope({ territory: 'will-frankfort' }, propertySnapshotAt)?.matchedHomes, 101);
  assert.deepEqual(willCountyHvacScope({ territory: 'will-homer' }, propertySnapshotAt), {
    zips: ['60491'], matchedHomes: 2, datedHvacPermits: 2, issuedSince: '2013-04-30', issuedThrough: '2025-08-08'
  });
  assert.equal(willCountyHvacScope({ source: 'dupage-assessor' }, propertySnapshotAt), null);
  assert.equal(willCountyHvacScope({ territory: 'will-missing' }, propertySnapshotAt), null);
  assert.equal(willCountyHvacScope({}, propertySnapshotAt.replace('955', '956')), null);
});
