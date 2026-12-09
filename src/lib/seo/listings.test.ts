import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUSINESS_LOCATIONS } from '../../data/seo/business-locations.ts';
import { buildMockListingsSnapshot } from '../../data/mock/listings.ts';
import type { Listing } from '../../domain/listings.ts';
import { checkField, competitorGaps, locationReport, newReviews, normHours, unreplied, withManual } from './listings.ts';

const [palos, orland] = BUSINESS_LOCATIONS as [typeof BUSINESS_LOCATIONS[0], typeof BUSINESS_LOCATIONS[0]];
const label = (d: string) => d;
const listing = (over: Partial<Listing>): Listing => ({
  locationId: 'palos-park', directory: 'google', externalId: 'x', url: null, name: 'Always Ready Repair', address: '8755 W 131st St, Palos Park, IL 60464',
  phone: '(708) 671-0813', website: 'https://www.alwaysreadyrepair.com/', hours: null, categories: ['HVAC contractor'], rating: 4.8, reviewCount: 100,
  method: 'serpapi', checkedAt: '2026-12-08T12:00:00Z', ...over
});

test('the Orland Park name and phone mismatch is flagged', () => {
  const snap = buildMockListingsSnapshot(new Date('2026-12-08T18:00:00Z'));
  const { flags } = locationReport(orland, snap, snap.listings, ['google'], label);
  const texts = flags.filter((f) => f.kind === 'mismatch').map((f) => f.text);
  assert.ok(texts.some((t) => t.startsWith('Name on google is “ARR Heating + Cooling”')), texts.join('\n'));
  assert.ok(texts.some((t) => t.startsWith('Phone on google is “(708) 555-0142”')), texts.join('\n'));
  assert.ok(texts.every((t) => t.endsWith('(canonical value not yet confirmed)')));
});

test('formatting differences are not mismatches', () => {
  const l = listing({ name: 'ALWAYS READY REPAIR', address: '8755 West 131st Street, Palos Park, Illinois 60464', phone: '+1 708.671.0813', website: 'http://alwaysreadyrepair.com/contact?utm=x' });
  for (const f of ['name', 'address', 'phone', 'website', 'category'] as const) assert.equal(checkField(palos, l, f).status, 'match', f);
  assert.equal(checkField(palos, listing({ address: '8755 W 131st St, Palos Park, IL 60465' }), 'address').status, 'mismatch');
  assert.equal(checkField(palos, listing({ phone: null }), 'phone').status, 'missing');
  assert.equal(checkField(palos, listing({}), 'hours').status, 'no-canonical');
  assert.equal(normHours('7:00 am - 7:00 pm'), normHours('7 AM–7 PM'));
  assert.equal(checkField(palos, listing({ directory: 'yelp', categories: ['Heating & Air Conditioning/HVAC'] }), 'category').status, 'match');
  assert.equal(checkField(palos, listing({ directory: 'yelp', address: null, unread: ['address'] }), 'address').status, 'not-read');
});

test('duplicate listings and missing directories are flagged', () => {
  const snap = buildMockListingsSnapshot(new Date('2026-12-08T18:00:00Z'));
  const kinds = locationReport(orland, snap, snap.listings, ['bing', 'yelp'], label).flags.map((f) => `${f.directory} ${f.kind}`);
  assert.ok(kinds.includes('bing duplicate'));
  assert.ok(kinds.includes('yelp no-listing'));
  // A hand check fills a directory the refresh didn't read, but never overrides one it did.
  const manual = [listing({ locationId: 'orland-park', directory: 'yelp', method: 'manual' }), listing({ locationId: 'orland-park', directory: 'bing', method: 'manual' })];
  const merged = withManual(snap.listings, manual).filter((l) => l.method === 'manual');
  assert.deepEqual(merged.map((l) => l.directory), ['yelp']);
});

test('reviews: new this week and unreplied after 48 hours', () => {
  const asOf = '2026-12-08T12:00:00Z';
  const rev = (id: string, published: string, repliedAt: string | null = null) => ({ locationId: 'palos-park', directory: 'google' as const, id, rating: 5, publishedAt: published, repliedAt, url: null });
  const reviews = [rev('a', '2026-12-06T13:00:00Z'), rev('b', '2026-12-06T11:00:00Z'), rev('c', '2026-12-01T11:00:00Z', '2026-12-01T15:00:00Z'), rev('d', '2026-11-20T11:00:00Z')];
  assert.deepEqual(newReviews(reviews, asOf).map((r) => r.id), ['a', 'b']);
  assert.deepEqual(unreplied(reviews, asOf).map((r) => r.id), ['d', 'b']);
});

test('competitor gaps compare ARR with the top five in Google order', () => {
  const comps = [6, 1, 2, 3, 4, 5].map((position) => ({ locationId: 'palos-park', position, name: `C${position}`, rating: 4.5, reviewCount: 500, website: null }));
  const gaps = competitorGaps(listing({ rating: 4.8, reviewCount: 412 }), comps, 'palos-park');
  assert.deepEqual(gaps.map((g) => g.competitor.name), ['C1', 'C2', 'C3', 'C4', 'C5']);
  assert.deepEqual([gaps[0]!.ratingGap, gaps[0]!.countGap], [0.3, -88]);
});

test('SerpApi results parse into listings, reviews and competitors without guessing', async () => {
  const { googleListing, googlePlaces, googleReviews, yelpListings, competitorsFrom, isOwn, claimListings } = await import('./listings-collect.ts');
  const at = '2026-12-08T12:00:00Z';
  const [place] = googlePlaces({ place_results: { title: 'Always Ready Repair', data_id: '0x1', place_id: 'ChIJ', address: '8755 W 131st St, Palos Park, IL 60464', phone: '(708) 671-0813',
    website: 'https://www.alwaysreadyrepair.com/', rating: 4.8, reviews: 412, type: ['HVAC contractor', 'Furnace repair service'], operating_hours: { monday: '7 AM–7 PM', sunday: 'Closed' } } });
  const l = googleListing(place!, 'palos-park', at);
  assert.deepEqual([l.externalId, l.categories, l.hours?.monday, l.reviewCount], ['0x1', ['HVAC contractor', 'Furnace repair service'], '7 AM–7 PM', 412]);
  for (const f of ['name', 'address', 'phone', 'website', 'category'] as const) assert.equal(checkField(palos, l, f).status, 'match', f);
  const reviews = googleReviews({ reviews: [
    { review_id: 'a', rating: 5, iso_date: '2026-12-01T10:00:00Z', response: { iso_date: '2026-12-01T18:00:00Z' }, user: { name: 'Not kept' }, snippet: 'Not kept' },
    { review_id: 'b', rating: 4, iso_date: '2026-12-02T10:00:00Z' }, { rating: 5 }
  ] }, 'palos-park');
  assert.deepEqual(reviews.map((r) => [r.id, r.repliedAt]), [['a', '2026-12-01T18:00:00.000Z'], ['b', null]]);
  assert.ok(!JSON.stringify(reviews).includes('Not kept'));
  const [y] = yelpListings({ organic_results: [{ title: 'Always Ready Repair', phone: '(708) 671-0813', categories: [{ title: 'Heating & Air Conditioning/HVAC' }], rating: 4.5, reviews: 38 }] }, at);
  assert.equal(checkField(palos, { ...y!, locationId: 'palos-park' }, 'website').status, 'not-read');
  // The same Yelp listing found by both locations' searches belongs to the first.
  const both = claimListings([{ ...y!, externalId: 'y1', locationId: 'palos-park' }, { ...y!, externalId: 'y1', locationId: 'orland-park' }]);
  assert.deepEqual(both.map((x) => x.locationId), ['palos-park']);
  const comps = competitorsFrom({ local_results: [{ title: 'Always Ready Repair', rating: 4.8 }, { title: 'Other HVAC', rating: 4.6, reviews: 90 }] }, 'palos-park', ['always ready repair'], BUSINESS_LOCATIONS);
  assert.deepEqual(comps.map((c) => [c.position, c.name]), [[1, 'Other HVAC']]);
  assert.equal(isOwn('Some Name', '708-671-0813', [], BUSINESS_LOCATIONS), true);
});
