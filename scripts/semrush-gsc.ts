/* Free check of Semrush's rankings against Google's own numbers: Search Console's average position for each of
 * Semrush's tracked keywords. Free; needs GSC_SERVICE_ACCOUNT (see README, `search-console` step).
 *
 *   node --experimental-strip-types --env-file-if-exists=.env scripts/semrush-gsc.ts [--date=2026-12-03] [--days=28]
 *
 * Not like for like: Search Console averages every time Google showed the site (all places, all people), Semrush is one
 * desktop check from ZIP 60462 a day. Keywords ARR never showed for, or too rare for Google to report, have no row. */

import { readFileSync } from 'node:fs';
import { accessToken, parseServiceAccount, searchAnalytics } from '../src/lib/seo/gsc.ts';
import { GSC_PROPERTY } from '../src/data/seo/targets.ts';

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1];
const DATE = arg('date') ?? '2026-12-03';
const DAYS = Number(arg('days') ?? 28);

const key = process.env.GSC_SERVICE_ACCOUNT?.trim();
if (!key) throw new Error('No GSC_SERVICE_ACCOUNT in .env: the path to the service-account JSON key, or the JSON itself.');
const sa = parseServiceAccount(key.startsWith('{') ? key : readFileSync(key, 'utf8'));
const property = process.env.GSC_PROPERTY?.trim() || GSC_PROPERTY;

// Google reports with a 2–3 day lag, so the window ends 3 days before the Semrush date.
const day = 86_400_000;
const end = new Date(Date.parse(`${DATE}T00:00:00Z`) - 3 * day).toISOString().slice(0, 10);
const start = new Date(Date.parse(`${end}T00:00:00Z`) - (DAYS - 1) * day).toISOString().slice(0, 10);

const baseline = readFileSync(`.seo/semrush-baseline-${DATE}.tsv`, 'utf8').trim().split('\n').map((l) => {
  const [keyword, , position] = l.split('|');
  return { keyword: keyword!.toLowerCase(), semrush: position ? Number(position) : null };
});

const token = await accessToken(sa);
const rows = await searchAnalytics(token, property, { startDate: start, endDate: end, dimensions: ['query', 'device'], rowLimit: 25000 }, fetch, sa.client_email);
const by = new Map<string, { desktop?: { position: number; impressions: number }; all: { posSum: number; impressions: number } }>();
for (const r of rows) {
  const [q, device] = [r.keys[0]!.toLowerCase(), r.keys[1]];
  const s = by.get(q) ?? { all: { posSum: 0, impressions: 0 } };
  s.all.posSum += r.position * r.impressions;
  s.all.impressions += r.impressions;
  if (device === 'DESKTOP') s.desktop = { position: r.position, impressions: r.impressions };
  by.set(q, s);
}

console.log(`Search Console ${property}, ${start} to ${end} (${DAYS} days) vs Semrush ${DATE} (ZIP 60462, desktop).\n`);
console.log(`${'keyword'.padEnd(42)} semrush  gsc-desktop  gsc-all  impressions`);
const out = baseline.map((b) => {
  const g = by.get(b.keyword);
  const all = g && g.all.impressions ? g.all.posSum / g.all.impressions : null;
  return { ...b, desktop: g?.desktop?.position ?? null, all, impressions: g?.all.impressions ?? 0 };
});
const f = (v: number | null) => (v == null ? '–' : v.toFixed(1)).padStart(7);
for (const r of [...out].sort((a, b) => b.impressions - a.impressions)) {
  console.log(`${r.keyword.padEnd(42)} ${f(r.semrush)}  ${f(r.desktop)}     ${f(r.all)}  ${String(r.impressions).padStart(6)}`);
}

const both = out.filter((r) => r.semrush != null && r.desktop != null);
const diffs = both.map((r) => Math.abs(r.semrush! - r.desktop!)).sort((a, b) => a - b);
const within = (k: number) => both.filter((r) => Math.abs(r.semrush! - r.desktop!) <= k).length;
console.log(`\nIn Search Console at all: ${out.filter((r) => r.impressions > 0).length} of ${out.length} keywords.`);
console.log(`Ranked in Semrush and shown on desktop in Search Console: ${both.length}.`);
if (both.length) {
  console.log(`Desktop position within 1: ${within(1)}, within 3: ${within(3)}, within 5: ${within(5)} of ${both.length}. Median gap: ${diffs[Math.floor(diffs.length / 2)]!.toFixed(1)}.`);
}
const missing = out.filter((r) => r.semrush != null && r.semrush <= 10 && r.impressions === 0).map((r) => r.keyword);
if (missing.length) console.log(`Semrush top 10 but no Search Console rows (rare searches, or a map-pack/AI Overview ranking): ${missing.join(', ')}.`);
