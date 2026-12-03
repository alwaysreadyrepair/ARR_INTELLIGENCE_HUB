import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapProperty, mapDetail, mapStories, storiesToDb, mapBasement, mapCentralAir, sanitizeTerm, type SnapshotRow } from './map.ts';

const row: SnapshotRow = {
  property_key: 'il-cook:24124080310000',
  parcel_id: '24124080310000',
  county: 'cook',
  township: 'Lake',
  zip: '60643',
  address_line: '9946 S WESTERN AVE',
  city: 'CHICAGO',
  address_zip: '60643',
  source_year: 2023,
  updated_at: '2026-09-25T15:10:02.144Z',
  year_built: 1958,
  sqft: 6329,
  stories: '2',
  heating_type: 'other',
  central_air: false,
  basement: 'Partial',
  fact_source: 'cook-assessor',
  fact_updated_at: '2026-09-25T15:10:03.524Z'
};

test('mapProperty maps a snapshot row to the domain shape', () => {
  const p = mapProperty(row);
  assert.equal(p.id, 'il-cook:24124080310000');
  assert.equal(p.pin, '24124080310000');
  assert.equal(p.address, '9946 S WESTERN AVE');
  assert.equal(p.city, 'CHICAGO');
  assert.equal(p.zip, '60643');
  assert.equal(p.county, 'cook');
  assert.equal(p.yearBuilt, 1958);
  assert.equal(p.sqft, 6329);
  assert.equal(p.stories, '2');
  assert.equal(p.heatingType, 'other');
  assert.equal(p.centralAir, 'no');
  assert.equal(p.basement, 'partial');
  assert.equal(p.lastHvacPermitOn, null);
  assert.equal(p.primarySource.source, 'cook-assessor');
  assert.equal(p.primarySource.label, 'Cook County Assessor — 2023');
  assert.equal(p.primarySource.sourceYear, 2023);
  assert.equal(p.lastRefreshedAt, '2026-09-25T15:10:03.524Z');
});

test('mapProperty falls back safely on nulls and unknown codes', () => {
  const p = mapProperty({
    ...row, county: 'mars', township: null, city: null, address_zip: null, zip: null,
    year_built: null, sqft: null, stories: 'xyz', heating_type: null, central_air: null,
    basement: null, source_year: null, fact_source: 'nope', fact_updated_at: null, updated_at: null
  });
  assert.equal(p.county, 'cook'); // unknown county falls back
  assert.equal(p.township, '');
  assert.equal(p.city, '');
  assert.equal(p.zip, '');
  assert.equal(p.yearBuilt, null);
  assert.equal(p.stories, null);
  assert.equal(p.heatingType, 'unknown');
  assert.equal(p.centralAir, 'unknown');
  assert.equal(p.basement, 'unknown');
  assert.equal(p.primarySource.source, 'manual'); // unknown source id falls back
  assert.equal(p.primarySource.label, 'Cook County Assessor'); // no year, no dash
  assert.equal(p.lastRefreshedAt, '');
});

test('stories map between county code and domain', () => {
  assert.equal(mapStories('3'), '3+');
  assert.equal(mapStories('1.5'), '1.5');
  assert.equal(mapStories('4'), null);
  assert.equal(storiesToDb('3+'), '3');
  assert.equal(storiesToDb('2'), '2');
});

test('basement and central air mapping', () => {
  assert.equal(mapBasement('Full Basement'), 'full');
  assert.equal(mapBasement('Crawl'), 'crawl');
  assert.equal(mapBasement('Slab'), 'slab');
  assert.equal(mapBasement(''), 'unknown');
  assert.equal(mapCentralAir(true), 'yes');
  assert.equal(mapCentralAir(null), 'unknown');
});

test('mapDetail adds empty history arrays (sources not loaded yet)', () => {
  const d = mapDetail(row);
  assert.deepEqual(d.permits, []);
  assert.deepEqual(d.sales, []);
  assert.deepEqual(d.overrides, []);
  assert.deepEqual(d.versions, []);
});

test('sanitizeTerm strips PostgREST filter metacharacters', () => {
  assert.equal(sanitizeTerm('14320 Ravinia'), '14320 Ravinia');
  assert.equal(sanitizeTerm('27-09-301-012'), '27 09 301 012');
  assert.equal(sanitizeTerm("a,b(c)*d%e"), 'a b c d e');
  assert.equal(sanitizeTerm('   '), '');
});
