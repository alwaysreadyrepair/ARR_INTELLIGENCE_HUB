import assert from 'node:assert/strict';
import test from 'node:test';
import { willCountyHvacScope } from './will-county-hvac.ts';

const firstPin = '0012345678900000';
const secondPin = '0012345678900001';
const homerPin = '0012345678900002';
const feed = {
  version: 1,
  reviewedOn: '2026-12-07',
  records: [
    { pin: firstPin, zip: '60423', issuedOn: '2012-01-02', permit: 'HVAC-1' },
    { pin: firstPin, zip: '60423', issuedOn: '2019-03-04', permit: 'HVAC-2' },
    { pin: secondPin, zip: '60448', issuedOn: '2020-05-06', permit: 'HVAC-3' },
    { pin: homerPin, zip: '60491', issuedOn: '2021-07-08', permit: 'HVAC-4' }
  ]
};
const home = (pin: string, zip: string) => ({ property_key: `il-will:${pin}`, zip });

test('refreshes the subtotal when the active parcel snapshot gains or loses exact ZIP and PIN matches', async () => {
  let parcels = [home(firstPin, '60423'), home(secondPin, '60423'), home(homerPin, '60491')];
  const readParcels = async () => parcels;
  const load = () => willCountyHvacScope({}, feed, readParcels);

  assert.deepEqual(await load(), {
    zips: ['60423', '60448', '60491'], matchedHomes: 2, datedHvacPermits: 3,
    issuedSince: '2012-01-02', issuedThrough: '2021-07-08', reviewedOn: '2026-12-07'
  });

  parcels = [home(secondPin, '60448'), home(homerPin, '60491')];
  assert.deepEqual(await load(), {
    zips: ['60423', '60448', '60491'], matchedHomes: 2, datedHvacPermits: 2,
    issuedSince: '2020-05-06', issuedThrough: '2021-07-08', reviewedOn: '2026-12-07'
  });
});

test('scopes county records to the selected territory and distinguishes zero matches from unavailability', async () => {
  const readParcels = async () => [home(homerPin, '60491')];
  assert.deepEqual(await willCountyHvacScope({ source: 'will-assessor', territory: 'will-frankfort' }, feed, readParcels), {
    zips: ['60423', '60448'], matchedHomes: 0, datedHvacPermits: 0,
    issuedSince: null, issuedThrough: null, reviewedOn: '2026-12-07'
  });
  assert.equal((await willCountyHvacScope({ territory: 'will-homer' }, feed, readParcels))?.datedHvacPermits, 1);
  assert.equal(await willCountyHvacScope({ source: 'dupage-assessor' }, feed, readParcels), null);
  assert.equal(await willCountyHvacScope({}, { ...feed, records: [...feed.records, feed.records[0]] }, readParcels), null);
});
