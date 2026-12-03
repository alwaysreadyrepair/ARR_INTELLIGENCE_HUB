/* One-off parity check: do DataForSEO's Google results give the same ARR positions as Semrush Position Tracking?
 *
 * Reads Semrush's rows for one day (.seo/semrush-baseline-<date>.tsv: keyword|volume|position|source|tags, exported
 * from the project's Rankings Overview), searches every keyword on Google desktop from the same ZIP through
 * DataForSEO (live, depth 100, AI Overview loaded), and compares. Semrush counts a map-pack listing and an AI Overview
 * citation as a ranking, so the position here is the best of: organic rank, place in the map pack, place among the
 * AI Overview's cited sites. Each part is also reported on its own.
 *
 *   node --experimental-strip-types --env-file-if-exists=.env scripts/semrush-parity.ts --dry-run
 *   node --experimental-strip-types --env-file-if-exists=.env scripts/semrush-parity.ts            # billed, ~$2.60
 *   node --experimental-strip-types scripts/semrush-parity.ts --reuse   # re-analyse saved results, free
 *
 * Raw results are saved to .seo/parity-raw/, so the analysis can be redone without paying again. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createClient, credentialsFromEnv, ESTIMATE, organicTask, parseOrganic, PATH } from '../src/lib/seo/dataforseo.ts';
import { BRAND } from '../src/data/seo/targets.ts';
import { ctr, NOT_RANKED_AS } from '../src/lib/seo/tracking.ts';

const DOMAIN = 'alwaysreadyrepair.com';
const ZIP = '60462';
const DEPTH = 100;
const DATE = process.argv.find((a) => a.startsWith('--date='))?.slice(7) ?? '2026-12-03';
const dry = process.argv.includes('--dry-run');
const reuse = process.argv.includes('--reuse');
const RAW = '.seo/parity-raw';

type Item = Record<string, any>;
interface Pos { organic: number | null; best: number | null; via: string | null }

/** ARR's ranking on one results page, read by the Hub's own parser (best of organic, map pack, AI Overview). */
const positions = (items: Item[]): Pos => {
  const { row } = parseOrganic([{ items }], DOMAIN, BRAND.names);
  return { organic: row.organic ?? null, best: row.position, via: row.via ?? null };
};

const baseline = readFileSync(`.seo/semrush-baseline-${DATE}.tsv`, 'utf8').trim().split('\n').map((l) => {
  const [keyword, volume, position, source, tags] = l.split('|');
  return { keyword: keyword!, volume: Number(volume), semrush: position ? Number(position) : null, source: source || null, tags: tags ?? '' };
});
const cost = baseline.length * (ESTIMATE.organicPer10 * (DEPTH / 10) + ESTIMATE.organicPer10);
console.log(`${baseline.length} keywords, Google desktop from ZIP ${ZIP}, depth ${DEPTH}. Estimated cost: $${cost.toFixed(2)} (list prices, live mode).`);
if (dry) process.exit(0);

const results = new Map<string, Item[]>();
if (reuse) {
  for (const b of baseline) {
    const f = `${RAW}/${encodeURIComponent(b.keyword)}.json`;
    if (existsSync(f)) results.set(b.keyword, JSON.parse(readFileSync(f, 'utf8')));
  }
} else {
  const creds = credentialsFromEnv(process.env);
  if (!creds) throw new Error('No DataForSEO credentials: set DATAFORSEO_LOGIN + DATAFORSEO_PASSWORD (or DATAFORSEO_API_KEY) in .env');
  const client = createClient(creds);
  // Free: confirm the ZIP is a DataForSEO location before paying for anything.
  const locs = await client.get<{ location_code: number; location_name: string }>('/v3/serp/google/locations/us');
  const loc = locs.result.find((l) => l.location_name.startsWith(`${ZIP},`));
  if (!loc) throw new Error(`ZIP ${ZIP} is not a DataForSEO location`);
  console.log(`Location: ${loc.location_name} (${loc.location_code})`);
  mkdirSync(RAW, { recursive: true });
  let spent = 0;
  // Five at a time; billed calls are never retried.
  for (let i = 0; i < baseline.length; i += 5) {
    await Promise.all(baseline.slice(i, i + 5).map(async (b) => {
      const { location_name: _drop, ...task } = organicTask(b.keyword, loc.location_name, DEPTH, true, 'desktop');
      try {
        const r = await client.post<{ items?: Item[] }>(PATH.organic, { ...task, location_code: loc.location_code });
        spent += r.cost;
        const items = r.result[0]?.items ?? [];
        results.set(b.keyword, items);
        writeFileSync(`${RAW}/${encodeURIComponent(b.keyword)}.json`, JSON.stringify(items));
      } catch (e) {
        console.error(`  ${b.keyword}: ${(e as Error).message}`);
      }
    }));
    process.stdout.write(`\r  ${Math.min(i + 5, baseline.length)}/${baseline.length}  $${spent.toFixed(3)}`);
  }
  console.log(`\nSpent $${spent.toFixed(3)} (DataForSEO's own per-task cost).`);
}

// ─── Compare ───
const rows = baseline.filter((b) => results.has(b.keyword)).map((b) => ({ ...b, d4s: positions(results.get(b.keyword)!) }));
const n = rows.length;
const within = (k: number) => rows.filter((r) => (r.semrush == null && r.d4s.best == null) || (r.semrush != null && r.d4s.best != null && Math.abs(r.semrush - r.d4s.best) <= k)).length;
const pct = (x: number) => `${((100 * x) / n).toFixed(1)}%`;
const vis = (get: (r: (typeof rows)[number]) => number | null) => (100 * rows.reduce((s, r) => s + ctr(get(r)), 0)) / n;
const avg = (get: (r: (typeof rows)[number]) => number | null) => rows.reduce((s, r) => s + (get(r) ?? NOT_RANKED_AS), 0) / n;
const dist = (get: (r: (typeof rows)[number]) => number | null) => [3, 10, 20, 100].map((k) => rows.filter((r) => (get(r) ?? 999) <= k).length).join(' / ');

console.log(`\nCompared ${n} of ${baseline.length} keywords.`);
console.log(`Same position: ${pct(within(0))}   within 1: ${pct(within(1))}   within 3: ${pct(within(3))}`);
console.log(`Both ranked or both not: ${pct(rows.filter((r) => (r.semrush == null) === (r.d4s.best == null)).length)}`);
for (const [label, get] of [['Semrush', (r: any) => r.semrush], ['DataForSEO best', (r: any) => r.d4s.best], ['DataForSEO organic only', (r: any) => r.d4s.organic]] as const) {
  console.log(`${label.padEnd(24)} visibility ${vis(get).toFixed(2)}%  avg position ${avg(get).toFixed(2)}  top 3/10/20/100 ${dist(get)}`);
}
console.log('\nBiggest differences (Semrush position source → DataForSEO organic / best / via):');
for (const r of rows.filter((r) => r.semrush !== r.d4s.best).sort((a, b) => Math.abs((b.semrush ?? 101) - (b.d4s.best ?? 101)) - Math.abs((a.semrush ?? 101) - (a.d4s.best ?? 101))).slice(0, 25)) {
  console.log(`  ${r.keyword.padEnd(42)} ${String(r.semrush ?? '–').padStart(3)} ${r.source ?? '   '} → ${r.d4s.organic ?? '–'} / ${r.d4s.best ?? '–'} / ${r.d4s.via ?? '–'}`);
}
