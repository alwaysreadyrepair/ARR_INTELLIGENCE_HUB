import assert from 'node:assert/strict';
import test from 'node:test';
import type { GscMetrics, SearchConsoleData, SeoBrand } from '../../domain/seo.ts';
import { searchConsoleOverview } from './overview.ts';

const brand: SeoBrand = { domain: 'alwaysreadyrepair.com', name: 'ARR', names: ['Always Ready Repair'], own: true };
const zero: GscMetrics = { clicks: 0, impressions: 0, ctr: 0, position: 0 };
const current: GscMetrics = { clicks: 2, impressions: 200, ctr: 0.01, position: 12 };

function searchConsole(totals: SearchConsoleData['totals']): SearchConsoleData {
  return {
    property: 'sc-domain:alwaysreadyrepair.com',
    fetchedAt: '2026-12-05T00:00:00Z',
    period: { start: '2026-11-07', end: '2026-12-04', days: 28 },
    previous: { start: '2026-10-10', end: '2026-11-06' },
    totals,
    daily: [],
    queries: [
      { ...current, query: 'Always Ready Repair', impressions: 900, prev: null },
      { ...current, query: 'furnace repair', prev: null },
      { ...current, query: 'boiler repair', impressions: 300, prev: null },
      { ...current, query: 'heat pump repair', position: 23, prev: null }
    ],
    pages: []
  };
}

test('overview uses site totals and prioritizes eligible non-brand search terms', () => {
  const previous = { clicks: 4, impressions: 160, ctr: 0.025, position: 9 };
  const data = searchConsoleOverview(searchConsole({ current, previous }), brand);
  assert.equal(data.clicks, 2);
  assert.equal(data.impressions, 200);
  assert.equal(data.clickRate, 0.01);
  assert.equal(data.clickChange, -0.5);
  assert.equal(data.impressionChange, 0.25);
  assert.equal(data.clickRateChange, -0.6);
  assert.deepEqual(data.opportunities?.map((row) => row.query), ['boiler repair', 'furnace repair']);
});

test('overview distinguishes missing comparison data from measured zeros', () => {
  const noTraffic = searchConsoleOverview(searchConsole({ current: zero, previous: zero }));
  assert.equal(noTraffic.clicks, 0);
  assert.equal(noTraffic.impressions, 0);
  assert.equal(noTraffic.clickRate, null);
  assert.equal(noTraffic.clickChange, null);
  assert.equal(noTraffic.clickRateChange, null);
  assert.equal(noTraffic.opportunities, null);

  const firstPeriod = searchConsoleOverview(searchConsole({ current, previous: zero }), brand);
  assert.equal(firstPeriod.clickRate, current.ctr);
  assert.equal(firstPeriod.impressionChange, null);
});
