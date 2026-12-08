import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { WeatherNormal, WeatherObservation } from '../domain/types.ts';
import { deliveryTime, dryRun, evaluateTriggers, planAlerts } from './weather-alerts.ts';

// NOAA GHCN-Daily highs and lows for Chicago Midway (USW00014819), 18 Jan – 8 Feb 2019, the polar-vortex cold wave.
// Pulled from the ACIS StnData service.
const MIDWAY_2019: [string, number, number][] = [
  ['2019-01-18', 32, 29], ['2019-01-19', 29, 15], ['2019-01-20', 18, 7], ['2019-01-21', 15, 8], ['2019-01-22', 36, 13],
  ['2019-01-23', 35, 21], ['2019-01-24', 23, 3], ['2019-01-25', 7, -5], ['2019-01-26', 13, -5], ['2019-01-27', 12, -2],
  ['2019-01-28', 35, 9], ['2019-01-29', 11, -9], ['2019-01-30', -9, -22], ['2019-01-31', 2, -20], ['2019-02-01', 21, 2],
  ['2019-02-02', 41, 15], ['2019-02-03', 49, 38], ['2019-02-04', 51, 30], ['2019-02-05', 34, 27], ['2019-02-06', 38, 33],
  ['2019-02-07', 46, 11], ['2019-02-08', 15, 5]
];
const src: WeatherObservation['source'] = { source: 'noaa-ncei', label: 'NOAA GHCN-Daily', retrievedAt: '2026-12-08T00:00:00Z' };
const obs: WeatherObservation[] = MIDWAY_2019.map(([date, tMaxF, tMinF]) => {
  const tAvgF = (tMaxF + tMinF) / 2;
  return { areaId: 'chi', date, tMaxF, tMinF, tAvgF, hdd: Math.max(0, 65 - tAvgF), cdd: Math.max(0, tAvgF - 65), precipIn: null, snowIn: null, source: src };
});
// Approximate 1991–2020 monthly heating/cooling degree-day normals for Chicago, as test inputs.
const HDD = [1150, 970, 800, 470, 220, 40, 5, 10, 90, 380, 720, 1060], CDD = [0, 0, 0, 5, 50, 220, 340, 300, 140, 15, 0, 0];
const normals: WeatherNormal[] = HDD.map((hdd, i) => ({ areaId: 'chi', month: i + 1, hdd, cdd: CDD[i]!, precipIn: 3 }));

test('dry run over the cold week of 28 Jan 2019 raises one alert, with its inputs', () => {
  const fired = dryRun(obs, normals, '2019-01-28', '2019-02-03');
  assert.equal(fired.length, 1);
  const [a] = fired;
  assert.equal(a!.kind, 'cold');
  assert.equal(a!.sentOn, '2019-01-28');
  assert.equal(a!.trigger.peakF, -22);
  assert.equal(a!.trigger.peakDate, '2019-01-30');
  assert.match(a!.trigger.reason, /^Low of -22°F on Jan 30, within 3 days; \d+ heating degree days over 7 days, \d+% of normal$/);
  assert.ok(a!.trigger.degreeDays && a!.trigger.degreeDays.value > a!.trigger.degreeDays.normal, 'shows HDD against normal');
});

test('the same event alerts again only when it gets worse', () => {
  const fired = dryRun(obs, normals, '2019-01-18', '2019-02-08');
  // The late-January wave escalates twice (3°F → -5°F → -22°F); after the early-February thaw, a new event starts.
  assert.deepEqual(fired.map((a) => `${a.sentOn} ${a.why} ${a.peakF}`), ['2019-01-18 new 3', '2019-01-19 worse -5', '2019-01-24 worse -22', '2019-02-06 new 5']);
  // A repeat of an unchanged trigger sends nothing.
  const t = fired[0]!.trigger;
  assert.equal(planAlerts([t], [fired[0]!], '2019-01-19').send.length, 0);
});

test('first freeze fires once per season and is skipped without observed history', () => {
  const forecast = [{ date: '2026-10-20', highF: 50, lowF: 38 }, { date: '2026-10-21', highF: 44, lowF: 30 }];
  const run = (lows: number[] | null) => evaluateTriggers({ today: '2026-10-20', forecast, normals, observedLowsThisSeason: lows }).map((t) => t.kind);
  assert.deepEqual(run([45, 40, 36]), ['first-freeze']);
  assert.deepEqual(run([45, 31]), []);
  assert.deepEqual(run(null), []);
});

test('heat needs two days in a row at 92°F or more', () => {
  const kinds = (highs: number[]) => evaluateTriggers({
    today: '2026-07-10', normals, observedLowsThisSeason: null,
    forecast: highs.map((h, i) => ({ date: `2026-07-1${i}`, highF: h, lowF: 72 }))
  }).map((t) => t.kind);
  assert.deepEqual(kinds([93, 88, 94, 85]), []);
  assert.deepEqual(kinds([88, 93, 95, 85]), ['heat']);
});

test('the heating-load rule only counts in the heating season', () => {
  const week = (month: string, high: number, low: number) => evaluateTriggers({
    today: `2026-${month}-01`, normals, observedLowsThisSeason: null,
    forecast: Array.from({ length: 7 }, (_, i) => ({ date: `2026-${month}-0${i + 1}`, highF: high, lowF: low }))
  }).map((t) => t.kind);
  assert.deepEqual(week('06', 60, 45), []); // a cool June week is far above the tiny June normal, but no demand spike
  assert.deepEqual(week('01', 12, 2), ['cold']);
});

test('alerts raised in quiet hours wait until 7 AM Chicago time', () => {
  const afternoon = new Date('2026-12-08T20:00:00Z'); // 2 PM CST
  assert.equal(deliveryTime(afternoon).toISOString(), afternoon.toISOString());
  assert.equal(deliveryTime(new Date('2026-12-09T04:30:00Z')).toISOString(), '2026-12-09T13:00:00.000Z'); // 10:30 PM → 7 AM CST
  assert.equal(deliveryTime(new Date('2026-07-09T08:00:00Z')).toISOString(), '2026-07-09T12:00:00.000Z'); // 3 AM → 7 AM CDT
});
