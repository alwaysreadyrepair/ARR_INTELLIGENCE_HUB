import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RankObservation } from '../../domain/seo.ts';
import { mockCompetitorWatch } from '../../data/mock/competitor-watch.ts';
import { validateSnapshot } from '../snapshots.ts';
import { buildMonth, offerLinks, upsertMonth, visibleLines, watchedPage, whatChanged, type MonthInputs } from './watch.ts';

const row = (keyword: string, arr: number | null, results: [string, number][]): RankObservation =>
  ({ date: '2026-12-01', keyword, marketId: 'palos', position: arr, url: null, topCompetitor: null, features: [], inLocalPack: false,
    results: results.map(([domain, position]) => ({ domain, position })) });

const seo = {
  takenAt: '2026-12-01T12:00:00Z',
  targets: { directories: ['yelp.com'] } as MonthInputs['seo'] extends infer T ? T extends { targets: infer U } ? U : never : never,
  competitors: [
    { domain: 'www.rival-a.com', name: 'Rival A', own: false, organicKeywords: null, estTraffic: null, top3Keywords: null, referringDomains: null, backlinks: null, trackedAppearances: 3 },
    { domain: 'yelp.com', name: 'Yelp', own: false, organicKeywords: null, estTraffic: null, top3Keywords: null, referringDomains: null, backlinks: null, trackedAppearances: 9 },
    { domain: 'alwaysreadyrepair.com', name: 'ARR', own: true, organicKeywords: null, estTraffic: null, top3Keywords: null, referringDomains: null, backlinks: null, trackedAppearances: 9 }
  ],
  rankings: [
    { ...row('old', 4, [['rival-a.com', 2]]), date: '2026-11-01' },
    row('furnace repair', 4, [['rival-a.com', 2], ['rival-b.com', 12]]),
    row('ac repair', null, [['www.rival-a.com', 7]]),
    row('hvac', 8, [['rival-b.com', 3]])
  ],
  ai: [
    { date: '2026-12-02', promptId: 'p', engine: 'chatgpt', answered: true, mentioned: false, cited: false, mentionRank: null, competitorsMentioned: ['rival-a.com'], citedDomains: [], excerpt: '' },
    { date: '2026-12-03', promptId: 'p', engine: 'chatgpt', answered: true, mentioned: true, cited: false, mentionRank: 1, competitorsMentioned: [], citedDomains: [], excerpt: '' },
    { date: '2026-11-03', promptId: 'p', engine: 'chatgpt', answered: true, mentioned: false, cited: false, mentionRank: null, competitorsMentioned: ['rival-a.com'], citedDomains: [], excerpt: '' }
  ]
} as unknown as NonNullable<MonthInputs['seo']>;

test('a month counts search overlap on the latest refresh, AI mentions in the month, and Maps reviews', () => {
  const m = buildMonth({
    month: '2026-12', takenAt: '2026-12-05T00:00:00Z', seo, topN: 5,
    rivals: [{ domain: 'https://www.rival-b.com/', name: 'Rival B' }],
    listings: { takenAt: '2026-12-04T00:00:00Z', competitors: [
      { locationId: 'palos', position: 1, name: 'Rival A', rating: 4.6, reviewCount: 300, website: 'https://rival-a.com/' },
      { locationId: 'orland', position: 2, name: 'Rival A', rating: 4.7, reviewCount: 120, website: 'https://www.rival-a.com/orland' }
    ] }
  });
  assert.deepEqual(m.competitors.map((c) => [c.domain, c.named]), [['rival-b.com', true], ['rival-a.com', false]], 'directories and ARR are never watched');
  const a = m.competitors.find((c) => c.domain === 'rival-a.com')!;
  assert.deepEqual([a.searches, a.overlap, a.trackedSearches], [2, 1, 3]);
  assert.deepEqual([a.aiMentions, a.aiAnswered], [1, 2]);
  assert.deepEqual([a.rating, a.reviews], [4.6, 300]);
  const b = m.competitors.find((c) => c.domain === 'rival-b.com')!;
  assert.deepEqual([b.searches, b.overlap, b.reviews, b.pages], [1, 1, null, null], 'position 12 is outside the top 10');
});

test('months merge in order, replacing a re-run month, and the mock months describe their changes', () => {
  const snap = mockCompetitorWatch(new Date('2026-12-08T12:00:00Z'));
  const [prev, cur] = snap.months;
  const again = upsertMonth(snap, { ...cur!, takenAt: 'later' }, 24);
  assert.deepEqual(again.months.map((m) => m.month), [prev!.month, cur!.month]);
  assert.equal(again.months[1]!.takenAt, 'later');
  assert.equal(upsertMonth(snap, { ...cur!, month: '2027-01' }, 2).months[0]!.month, cur!.month, 'keeps only the newest');

  const changes = whatChanged(prev!, cur!);
  const kinds = (domain: string) => changes.filter((c) => c.domain.startsWith(domain)).map((c) => c.kind);
  assert.deepEqual(kinds('prairie'), ['searches', 'ai', 'reviews', 'site', 'offers']);
  assert.deepEqual(kinds('swsheating'), [], 'small moves are left out');
  assert.deepEqual(kinds('willcounty'), ['new']);
  assert.deepEqual(kinds('lakeview'), ['gone']);
  assert.deepEqual(kinds('midwest'), ['searches', 'reviews', 'rating']);
  assert.ok(changes.find((c) => c.kind === 'offers')!.text.includes('$79 furnace tune-up'));
});

test('site check: visible text, offer lines and same-site offer links', () => {
  const html = `<html><head><title>Best HVAC &amp; Air</title><style>.x{}</style><script>var a='$1 off'</script></head><body>
    <nav><a href="/specials?utm=1">Specials</a><a href="https://other.com/coupons">x</a><a href="/about">About</a><a href="/financing">Pay later</a></nav>
    <p>Get <b>$79</b> furnace tune-up this month</p><div>Family owned since 1990</div><li>0% financing available</li></body></html>`;
  const lines = visibleLines(html);
  assert.ok(!lines.some((l) => l.includes('$1 off')), 'scripts are not visible text');
  const p = watchedPage('https://www.best.com/', html);
  assert.equal(p.title, 'Best HVAC & Air');
  assert.deepEqual(p.offers, ['Get $79 furnace tune-up this month', '0% financing available']);
  assert.deepEqual(offerLinks(html, 'https://www.best.com/'), ['https://www.best.com/specials', 'https://www.best.com/financing']);
  assert.notEqual(watchedPage('u', html.replace('$79', '$69')).hash, p.hash);
});

test('a watch snapshot validates on its per-month takenAt, with no file-level timestamp', () => {
  const snapshot = mockCompetitorWatch(new Date('2026-12-08T12:00:00Z'));
  assert.equal(validateSnapshot('watch', snapshot), snapshot);
  assert.throws(() => validateSnapshot('watch', { version: 1, months: [{ ...snapshot.months[0], takenAt: 'not a date' }] }), /months are missing or malformed/);
});
