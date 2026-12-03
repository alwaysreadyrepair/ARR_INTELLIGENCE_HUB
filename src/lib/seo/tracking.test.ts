import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cannibalization, checkVolumes, compare, ctr, domainStats, featureStats, keepDates, metrics, pageStats, period, readTrackingFilter, scope,
  summarize, tagStats, targetStats, toCsv, topNMoves
} from './tracking.ts';
import { parseAiMode, parseKeywordDifficulty, parseOrganic, parseSearchIntent, refersTo } from './dataforseo.ts';
import type { KeywordMetric, RankObservation, SeoTargets } from '../../domain/seo.ts';

const OWN = 'alwaysreadyrepair.com';
const T: SeoTargets = {
  domain: OWN, brand: { domain: OWN, name: 'ARR', names: ['ARR'], own: true },
  markets: [{ id: 'm1', city: 'One', locationName: 'x', lat: 0, lon: 0 }, { id: 'm2', city: 'Two', locationName: 'y', lat: 0, lon: 0 }],
  keywords: [{ keyword: 'a', service: 'furnace', tags: ['money', 'heating'] }, { keyword: 'b', service: 'ac', tags: ['cooling'] }],
  prompts: [], engines: [], competitors: [{ domain: 'rival.example', name: 'Rival', names: ['Rival'], own: false }], rankDepth: 50,
  devices: ['desktop', 'mobile'], directories: ['yelp.com']
};
const KW: KeywordMetric[] = [
  { keyword: 'a', service: 'furnace', searchVolume: 400, cpc: 10, competition: 'HIGH', monthly: [] },
  { keyword: 'b', service: 'ac', searchVolume: 800, cpc: 10, competition: 'HIGH', monthly: [] }
];
const row = (date: string, keyword: string, marketId: string, position: number | null, o: Partial<RankObservation> = {}): RankObservation => ({
  date, keyword, marketId, device: 'desktop', position, url: position == null ? null : `https://${OWN}/${keyword}`, topCompetitor: null,
  features: [], inLocalPack: false, ...o
});

test('ctr curve: #1 is 100%, falls with position, zero when not ranked', () => {
  assert.equal(ctr(1), 1);
  assert.ok(ctr(2) < ctr(1) && ctr(11) < ctr(10) && ctr(21) < ctr(20) && ctr(100) > 0);
  assert.equal(ctr(null), 0);
  assert.equal(ctr(101), 0);
});

test('checkVolumes splits a keyword over the cities and devices it is checked in', () => {
  const v = checkVolumes(KW, T);
  assert.equal(v.get('a'), 100); // 400 / (2 markets × 2 devices)
  assert.equal(checkVolumes(KW, { ...T, keywords: [{ keyword: 'b', service: 'ac', markets: ['m1'] }] }).get('b'), 400);
});

test('metrics: visibility averages click share, unranked counts as 100 in the average', () => {
  const vol = new Map([['a', 100]]);
  const m = metrics([row('d', 'a', 'm1', 1), row('d', 'a', 'm2', null)], vol);
  assert.equal(m.visibility, 0.5);
  assert.ok(Math.abs(m.traffic - 36.4) < 1e-9); // 100 searches × 36.4% clicking #1
  assert.equal(m.avgPosition, 50.5);
  assert.deepEqual([m.top3, m.ranked, m.checks], [1, 1, 2]);
});

test('period snaps to refreshes and defaults to the last two', () => {
  const ds = ['2026-11-02', '2026-11-09', '2026-11-16'];
  assert.deepEqual(period(ds), { from: '2026-11-09', to: '2026-11-16' });
  assert.deepEqual(period(ds, '2026-11-01', '2026-11-12'), { from: '2026-11-02', to: '2026-11-09' });
  assert.deepEqual(period(['2026-11-16']), { from: '2026-11-16', to: '2026-11-16' });
  assert.equal(period([]), null);
});

test('readTrackingFilter keeps only known values; scope filters by tag and device', () => {
  const f = readTrackingFilter(new URL('http://x/?market=m2&device=mobile&tag=money&service=bogus&from=2026-11-02&to=nope'), T);
  assert.deepEqual(f, { from: '2026-11-02', to: null, marketId: 'm2', device: 'mobile', service: undefined, tag: 'money' });
  const rows = [row('d', 'a', 'm2', 1, { device: 'mobile' }), row('d', 'b', 'm2', 1, { device: 'mobile' }), row('d', 'a', 'm2', 1)];
  assert.equal(scope(rows, f, T).length, 1);
});

test('compare classifies moves and topNMoves counts entries and exits', () => {
  const rows = [
    row('d1', 'a', 'm1', 5), row('d2', 'a', 'm1', 2),
    row('d1', 'b', 'm1', null), row('d2', 'b', 'm1', 8),
    row('d1', 'a', 'm2', 3), row('d2', 'a', 'm2', null)
  ];
  const ch = compare(rows, { from: 'd1', to: 'd2' }, new Map([['a', 10], ['b', 10]]));
  const by = Object.fromEntries(ch.map((c) => [c.key, c]));
  assert.equal(by['a|m1|desktop']!.status, 'improved');
  assert.equal(by['a|m1|desktop']!.delta, 3);
  assert.equal(by['b|m1|desktop']!.status, 'new');
  assert.equal(by['a|m2|desktop']!.status, 'lost');
  assert.ok(by['a|m1|desktop']!.visDelta > 0 && by['a|m2|desktop']!.visDelta < 0);
  assert.deepEqual(topNMoves(ch, 3), { now: 1, gained: 1, lost: 1 });
});

test('domainStats ranks every domain on the pages, honours depth, falls back on old rows', () => {
  const rows = [
    row('d2', 'a', 'm1', 2, { results: [{ domain: 'yelp.com', position: 1 }, { domain: OWN, position: 2 }, { domain: 'rival.example', position: 15 }] }),
    row('d2', 'b', 'm1', null, { topCompetitor: { domain: 'rival.example', position: 1 } })
  ];
  const s = domainStats(rows, { from: 'd2', to: 'd2' }, new Map(), OWN, 20);
  assert.deepEqual(s.map((x) => x.domain), ['rival.example', 'yelp.com', OWN], '#1 + #15 beats a single #1');
  assert.equal(s.find((x) => x.domain === 'rival.example')!.searches, 2);
  assert.equal(domainStats(rows, { from: 'd2', to: 'd2' }, new Map(), OWN, 10).find((x) => x.domain === 'rival.example')!.searches, 1);
  assert.ok(s.find((x) => x.own)!.spread > 0);
});

test('pageStats marks new and lost pages and tracking URLs; cannibalization finds split searches', () => {
  const rows = [
    row('d1', 'a', 'm1', 3, { url: 'https://x/old' }),
    row('d2', 'a', 'm1', 2, { url: 'https://x/?utm_source=gbp', urls: [{ url: 'https://x/?utm_source=gbp', position: 2 }, { url: 'https://x/city', position: 9 }] }),
    row('d2', 'b', 'm1', 4, { url: 'https://x/b' })
  ];
  const p = pageStats(rows, { from: 'd1', to: 'd2' }, new Map([['a', 100], ['b', 100]]));
  // Every ARR page in the results counts (Semrush's Pages report), not only the best one per search.
  assert.deepEqual(p.map((x) => [x.url, x.status]), [['https://x/?utm_source=gbp', 'new'], ['https://x/b', 'new'], ['https://x/city', 'new'], ['https://x/old', 'lost']]);
  assert.deepEqual([p[2]!.searches, p[2]!.avgPosition], [1, 9]);
  assert.ok(p[0]!.tracking);
  const c = cannibalization(rows.filter((r) => r.date === 'd2'), new Map());
  assert.equal(c.affected.length, 1);
  assert.equal(c.health, 0.5);
  assert.deepEqual(c.pages.map((x) => x.url).sort(), ['https://x/?utm_source=gbp', 'https://x/city']);
});

test('tagStats, featureStats and targetStats roll up', () => {
  const rows = [
    row('d', 'a', 'm1', 1, { features: ['local_pack', 'ai_overview'], owned: ['local_pack'] }),
    row('d', 'b', 'm1', null, { features: ['local_pack'], inLocalPack: true }),
    row('d', 'a', 'm1', 4, { device: 'mobile', features: [] })
  ];
  const tags = tagStats(rows, { from: 'd', to: 'd' }, T, KW, new Map());
  assert.deepEqual(tags.map((x) => [x.tag, x.keywords]), [['heating', 1], ['money', 1], ['cooling', 1]]);
  assert.equal(tags.find((x) => x.tag === 'money')!.volume, 400);
  assert.deepEqual(featureStats(rows), [{ feature: 'local_pack', shown: 2, owned: 2 }, { feature: 'ai_overview', shown: 1, owned: 0 }]);
  assert.deepEqual(targetStats(rows, { from: 'd', to: 'd' }, new Map()).map((x) => [x.device, x.now.checks]), [['desktop', 2], ['mobile', 1]]);
});

test('summarize writes the headline changes', () => {
  const rows = [
    row('d1', 'a', 'm1', 9, { results: [{ domain: 'yelp.com', position: 20 }] }), row('d2', 'a', 'm1', 1, { results: [{ domain: 'yelp.com', position: 1 }] }),
    row('d1', 'b', 'm1', 2), row('d2', 'b', 'm1', 6)
  ];
  const lines = summarize({ rows, p: { from: 'd1', to: 'd2' }, vol: new Map([['a', 10], ['b', 10]]), t: T, kwMetrics: KW, label: { market: (id) => id, date: (d) => d, keyword: (k) => k } });
  assert.match(lines[0]!, /^Visibility rose to/);
  assert.match(lines[1]!, /improved in 1 searches and declined in 1/);
  assert.ok(lines.some((l) => /yelp\.com isn't a tracked competitor.*\(a directory\)/.test(l)));
  assert.match(summarize({ rows, p: { from: 'd2', to: 'd2' }, vol: new Map(), t: T, kwMetrics: KW, label: { market: String, date: String, keyword: String } })[0]!, /Only one refresh/);
});

test('keepDates keeps recent days and one refresh per older week', () => {
  const ds = ['2026-05-01', '2026-08-03', '2026-08-04', '2026-08-06', '2026-11-17', '2026-11-18'];
  assert.deepEqual(keepDates(ds, '2026-11-19', 35, 26), ['2026-08-06', '2026-11-17', '2026-11-18']);
});

test('toCsv quotes, escapes and defuses formulas', () => {
  assert.equal(toCsv(['a', 'b'], [['x,y', '=HYPERLINK("e")'], [-1.23456, null]]), 'a,b\r\n"x,y","\'=HYPERLINK(""e"")"\r\n-1.2346,\r\n');
});

test('parseOrganic keeps every domain, every ARR page and the features ARR shows in', () => {
  const p = parseOrganic([{
    item_types: ['organic', 'people_also_ask', 'ai_overview'],
    items: [
      { type: 'people_also_ask', items: [{ type: 'people_also_ask_element', expanded_element: [{ url: 'https://www.alwaysreadyrepair.com/faq' }] }] },
      { type: 'ai_overview', references: [{ url: 'https://yelp.com/x' }] },
      { type: 'organic', rank_group: 1, domain: 'www.yelp.com', url: 'https://www.yelp.com/a' },
      { type: 'organic', rank_group: 2, domain: 'www.alwaysreadyrepair.com', url: 'https://www.alwaysreadyrepair.com/' },
      { type: 'organic', rank_group: 3, domain: 'yelp.com', url: 'https://yelp.com/b' },
      { type: 'organic', rank_group: 4, domain: 'alwaysreadyrepair.com', url: 'https://alwaysreadyrepair.com/city' }
    ]
  }], OWN);
  assert.deepEqual(p.row.results, [{ domain: 'yelp.com', position: 1 }, { domain: OWN, position: 2 }]);
  assert.deepEqual(p.row.urls, [{ url: 'https://www.alwaysreadyrepair.com/', position: 2 }, { url: 'https://alwaysreadyrepair.com/city', position: 4 }]);
  assert.deepEqual(p.row.owned, ['people_also_ask']);
  assert.ok(refersTo({ a: [{ b: 'blog.alwaysreadyrepair.com' }] }, OWN));
  assert.ok(!refersTo({ a: 'https://alwaysreadyrepair.com.evil.example/' }, OWN));
});

test('AI Mode, intent and difficulty parsers', () => {
  const a = parseAiMode([{ items: [{ type: 'ai_overview', markdown: 'Try **Always Ready Repair**.', references: [{ url: 'https://alwaysreadyrepair.com/' }] }] }]);
  assert.equal(a.text, 'Try Always Ready Repair.');
  assert.equal(a.citations[0]!.domain, OWN);
  assert.deepEqual(parseAiMode([]), { text: '', citations: [] });
  assert.deepEqual([...parseSearchIntent([{ items: [{ keyword: 'Furnace Repair', keyword_intent: { label: 'commercial' } }, { keyword: 'x', keyword_intent: { label: 'weird' } }] }])], [['furnace repair', 'commercial']]);
  assert.deepEqual([...parseKeywordDifficulty([{ items: [{ keyword: 'A', keyword_difficulty: 42 }, { keyword: 'b' }] }])], [['a', 42]]);
});


/* ARR's own Semrush Position Tracking project on 2026-12-03 (116 keywords, ZIP 60462, desktop, local volume):
 * ARR's position and local monthly volume per keyword, from Semrush's Rankings Overview. Semrush's Landscape showed
 * visibility 16.29%, average position 33.51, top 3/10/20/100 of 20/43/65/89 and estimated traffic 1.67 a day. */
const SEMRUSH_POS = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 6, 7, 7, 8, 8, 8, 9, 9, 9, 9, 9, 9, 9, 11, 11, 11, 12, 12, 12, 12, 13, 15, 15, 15, 15, 16, 16, 17, 17, 18, 19, 19, 20, 20, 20, 21, 21, 21, 22, 22, 23, 23, 24, 24, 24, 25, 26, 26, 26, 27, 27, 28, 29, 29, 33, 36, 41, 41, 47, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null];
const SEMRUSH_VOL = [0, 0, 0, 0, 20, 0, 0, 20, 0, 0, 0, 10, 50, 70, 30, 0, 0, 0, 20, 30, 0, 0, 50, 0, 0, 0, 0, 0, 0, 30, 0, 20, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 30, 0, 0, 0, 30, 0, 0, 0, 0, 0, 40, 0, 0, 0, 0, 0, 0, 10, 0, 10, 0, 0, 0, 0, 0, 0, 20, 0, 0, 0, 90, 0, 30, 20, 30, 0, 0, 0, 10, 0, 20, 0, 20, 10, 10];

test('reproduces Semrush Landscape figures from the same positions', () => {
  const rows = SEMRUSH_POS.map((p, i) => row('d', 'k' + i, 'm1', p));
  const vol = new Map(SEMRUSH_VOL.map((v, i) => ['k' + i, v]));
  const m = metrics(rows, vol);
  assert.equal((m.visibility * 100).toFixed(2), '16.29');
  assert.equal(m.avgPosition!.toFixed(2), '33.51');
  assert.deepEqual([m.top3, m.top10, m.top20, m.ranked], [20, 43, 65, 89]);
  assert.equal((m.traffic / 30).toFixed(2), '1.67'); // Semrush shows visits a day
  assert.equal(ctr(2), 0.3434);
  assert.ok(ctr(60) < ctr(58) && ctr(60) > ctr(70) && ctr(100) > 0 && ctr(101) === 0);
});
