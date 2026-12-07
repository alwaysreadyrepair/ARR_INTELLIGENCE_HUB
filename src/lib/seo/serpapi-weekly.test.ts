import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runWeeklySerpApi, weekStarting } from '../../../scripts/seo-serpapi-weekly.ts';
import type { SeoSnapshot } from '../../domain/seo.ts';

const now = new Date('2026-12-07T15:00:00Z');
const data = {
  targets: { trackingProvider: 'serpapi' },
  rankings: [{}], local: [{}], ai: [{ answered: true, via: 'serpapi' }],
  collectedAt: { rankings: '2026-12-06T15:00:00Z', local: '2026-12-06T15:00:00Z', ai: '2026-12-06T15:00:00Z' }
} as SeoSnapshot;

test('weekly identity follows Chicago Mondays through the year boundary', () => {
  assert.equal(weekStarting(new Date('2026-12-07T05:59:59Z')), '2026-11-30');
  assert.equal(weekStarting(new Date('2026-12-07T06:00:00Z')), '2026-12-07');
  assert.equal(weekStarting(new Date('2027-01-01T09:00:00Z')), '2026-12-28');
});

test('a complete current-week collection spends no additional searches', async () => {
  const ts = now.toISOString();
  const current = { ...data, collectedAt: { rankings: ts, local: ts, ai: ts } };
  assert.equal(await runWeeklySerpApi(current, now, async () => assert.fail(), () => assert.fail()), 'current');
});

test('a second delivery for the same week skips collection', async () => {
  const markers = new Set<string>();
  const claim = async (week: string) => {
    if (markers.has(week)) return false;
    markers.add(week);
    return true;
  };
  let collections = 0;
  const collect = () => { collections++; };
  assert.equal(await runWeeklySerpApi(data, now, claim, collect), 'published');
  assert.equal(await runWeeklySerpApi(data, now, claim, collect), 'claimed');
  assert.equal(collections, 1);
});

test('a stale or incomplete series runs only when a weekly claim was won', async () => {
  const weeklyKeys: string[] = [];
  const ts = now.toISOString();
  const incomplete = { ...data, ai: [], collectedAt: { rankings: ts, local: ts, ai: ts } };
  const result = await runWeeklySerpApi(incomplete, now, async week => Boolean(weeklyKeys.push(week)), () => weeklyKeys.push('collected'));
  assert.equal(result, 'published');
  assert.deepEqual(weeklyKeys, ['2026-12-07', 'collected']);
});

test('a collection error preserves the weekly claim so a duplicate does not run searches', async () => {
  let claimed = false;
  const claim = async () => {
    if (claimed) return false;
    claimed = true;
    return true;
  };
  await assert.rejects(runWeeklySerpApi(data, now, claim, () => { throw new Error('collection failed'); }), /collection failed/);
  assert.equal(await runWeeklySerpApi(data, now, claim, () => assert.fail()), 'claimed');
});
