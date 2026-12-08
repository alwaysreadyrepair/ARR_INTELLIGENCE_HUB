/* Monthly competitor watch (growth module 7). Free: reads the SEO and listings snapshots and fetches each
 * competitor's own homepage and up to three offer/pricing pages linked from it. Writes .watch/snapshot.json with
 * this month added or replaced; publish with `npm run snapshot -- push watch production`.
 *
 *   npm run competitors:watch                # build this month and write the snapshot
 *   npm run competitors:watch -- --dry-run   # show what would be written
 *   npm run competitors:watch -- --no-sites  # skip the site fetches
 *
 * Snapshots are read from S3 (SNAPSHOT_BUCKET, SNAPSHOT_ENVIRONMENT) or, with SNAPSHOT_STORE=local, from .seo/ and
 * .listings/. Meta ads are not collected: the Ad Library API covers only political and issue ads in the US. */
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { NAMED_RIVALS, WATCH_MONTHS_KEPT, WATCH_TOP_N } from '../src/data/seo/rivals.ts';
import type { CompetitorWatchSnapshot, WatchedPage } from '../src/domain/competitor-watch.ts';
import { createSnapshotReader, snapshotFile, validateSnapshot } from '../src/lib/snapshots.ts';
import { buildMonth, offerLinks, upsertMonth, watchedPage, watchList, whatChanged } from '../src/lib/seo/watch.ts';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const noSites = args.includes('--no-sites');
const UA = 'Mozilla/5.0 (compatible; HubCompetitorWatch/1.0)';

async function fetchHtml(url: string): Promise<{ html: string; url: string }> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!(res.headers.get('content-type') ?? '').includes('html')) throw new Error('not an HTML page');
  return { html: (await res.text()).slice(0, 2_000_000), url: res.url };
}

async function checkSite(domain: string): Promise<WatchedPage[]> {
  const home = `https://${domain}/`;
  try {
    const { html, url } = await fetchHtml(home);
    const pages = [watchedPage(home, html)];
    for (const link of offerLinks(html, url)) {
      try { pages.push(watchedPage(link, (await fetchHtml(link)).html)); }
      catch (e) { pages.push({ url: link, title: null, hash: null, offers: [], error: (e as Error).message }); }
    }
    return pages;
  } catch (e) {
    return [{ url: home, title: null, hash: null, offers: [], error: (e as Error).message }];
  }
}

const read = createSnapshotReader(process.env);
const load = async <K extends 'seo' | 'listings' | 'watch'>(kind: K) => {
  const raw = await read(kind).catch((e: Error) => { console.warn(`  ${kind} snapshot: ${e.message}`); return null; });
  return raw === null ? null : validateSnapshot(kind, raw);
};

const now = new Date();
const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit' }).format(now).slice(0, 7);
const [seo, listings, existing] = await Promise.all([load('seo'), load('listings'), load('watch')]);
if (!seo) console.warn('No SEO snapshot: search overlap and AI mentions will be empty.');
if (!listings) console.warn('No listings snapshot: ratings and reviews will be empty.');

const list = watchList({ seo, rivals: NAMED_RIVALS, topN: WATCH_TOP_N });
console.log(`Competitor watch for ${month}: ${list.length} competitors (${NAMED_RIVALS.length} named rivals).`);
const pages = new Map<string, WatchedPage[]>();
if (!noSites) for (const c of list) {
  const p = await checkSite(c.domain);
  pages.set(c.domain, p);
  console.log(`  ${c.domain}: ${p.filter((x) => !x.error).length} of ${p.length} pages read, ${p.reduce((n, x) => n + x.offers.length, 0)} offer lines`);
}

const entry = buildMonth({ month, takenAt: now.toISOString(), seo, listings, rivals: NAMED_RIVALS, topN: WATCH_TOP_N, pages: noSites ? undefined : pages });
const next: CompetitorWatchSnapshot = upsertMonth(existing, entry, WATCH_MONTHS_KEPT);
const prev = next.months.filter((m) => m.month < month).at(-1);
if (prev) {
  const changes = whatChanged(prev, entry);
  console.log(`\nChanged since ${prev.month}: ${changes.length}`);
  for (const c of changes) console.log(`  ${c.name}: ${c.text}`);
}

if (dryRun) {
  console.log('\nDry run: nothing written.');
} else {
  const file = snapshotFile('watch');
  await mkdir('.watch', { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(next, null, 2));
  await rename(`${file}.tmp`, file);
  console.log(`\nWrote ${file} (${next.months.length} months). Publish: npm run snapshot -- push watch production`);
}
