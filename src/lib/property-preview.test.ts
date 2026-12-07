import assert from 'node:assert/strict';
import test from 'node:test';
import type { Property } from '../domain/types.ts';
import { catalogPropertyPreview, propertyIdFromRoute, propertyResultsLink, servicePropertyPreview } from './property-preview.ts';

test('county preview uses the selected parcel and leaves out unavailable facts', () => {
  const preview = catalogPropertyPreview({ pin: '0102300004', address: '10 Oak St', city: 'Naperville',
    zip: '60564', year_built: null, sqft: 1700 }, 'DuPage County Assessor · 2026');
  assert.equal(preview.address, '10 Oak St');
  assert.equal(preview.location, 'Naperville, IL 60564');
  assert.deepEqual(preview.facts, [['PIN', '0102300004'], ['Building area', '1,700 sq ft']]);
  assert.equal(preview.source, 'DuPage County Assessor · 2026');
});

test('service preview shows recorded property and equipment facts', () => {
  const site: Property = {
    id: 'home-1', address: '10 Oak St', city: 'Palos Park', zip: '60464', pin: '23-26-115-015-0000',
    county: 'cook', township: 'Palos', yearBuilt: 1986, sqft: 1950, stories: '2', heatingType: 'heat-pump',
    centralAir: 'yes', basement: 'unknown', lastHvacPermitOn: '2022-12-09', weatherAreaId: 'palos',
    primarySource: { source: 'cook-assessor', label: 'Cook County Assessor', retrievedAt: '2026-12-06' },
    lastRefreshedAt: '2026-12-06'
  };
  const preview = servicePropertyPreview(site, '/properties/home-1?view=map&zip=60464');
  assert.deepEqual(preview.facts, [['PIN', '23-26-115-015-0000'], ['Year built', '1986'],
    ['Building area', '1,950 sq ft'], ['Stories', '2'], ['Heating', 'Heat pump'], ['Central air', 'Yes'],
    ['Last HVAC permit', 'Dec 9, 2022']]);
  assert.equal(preview.recordHref, '/properties/home-1?view=map&zip=60464');
});

test('opening and closing a result preserves ZIP, search, page, and repeated columns', () => {
  const url = new URL('https://hub.example/properties?view=map&zip=60464&q=Oak&page=2&col=pin&col=built');
  const selected = propertyResultsLink(url, { parcel: '0102300004' });
  assert.equal(selected, '/properties?view=map&zip=60464&q=Oak&page=2&col=pin&col=built&parcel=0102300004');
  assert.equal(propertyResultsLink(new URL(selected, url)), '/properties?view=map&zip=60464&q=Oak&page=2&col=pin&col=built');
  assert.equal(propertyResultsLink(url, { path: '/properties/home-1' }), '/properties/home-1?view=map&zip=60464&q=Oak&page=2&col=pin&col=built');
});

test('full property records accept both encoded and plain property IDs', () => {
  const id = 'il-cook:27054040100000';
  assert.equal(propertyIdFromRoute(encodeURIComponent(id)), id);
  assert.equal(propertyIdFromRoute(id), id);
  assert.equal(propertyIdFromRoute('invalid%'), 'invalid%');
  assert.equal(propertyIdFromRoute(undefined), '');
});
