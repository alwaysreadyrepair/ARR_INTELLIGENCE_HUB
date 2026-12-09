/* Collects the free SEO data (site audit and Google Search Console) and writes the snapshot the Hub's SEO pages read.
 * Rankings, Google Maps and Google AI Overview tracking come from scripts/seo-serpapi-refresh.ts; this script keeps
 * whatever those series already hold.
 *
 *   npm run seo:refresh -- --dry-run              list the steps that would run
 *   npm run seo:refresh -- --only=audit           the site crawl only (no credentials needed)
 *   npm run seo:refresh -- --only=search-console  Google Search Console only (needs GSC_SERVICE_ACCOUNT)
 *   npm run seo:refresh                           site audit, plus Search Console when configured
 *   SNAPSHOT_STORE=local SEO_DATA_SOURCE=snapshot npm run dev  review the snapshot locally
 *
 * Search Console: GSC_SERVICE_ACCOUNT is a service-account JSON key, or the path to the key file (add the account's
 * client_email as a user on the property in Search Console first), or the saved login `npm run gsc:login` writes. GSC_PROPERTY overrides the property in
 * src/data/seo/targets.ts. Without GSC_SERVICE_ACCOUNT a full refresh skips the step and keeps the old data.
 *
 * Output: .seo/snapshot.json and .seo/history/<date>.json. A step that fails is reported and skipped; the previous
 * snapshot's data for that step is kept. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuditIssue, AuditPage, SearchConsoleData, SeoDataset, SeoSnapshot, SiteAudit } from '../src/domain/seo.ts';
import { BRAND, DEVICES, ENGINES, GSC_PROPERTY, GSC_WINDOW_DAYS, KEYWORDS, MARKETS, NOT_COMPETITORS, PROMPTS, SITE_DOMAIN } from '../src/data/seo/targets.ts';
import { extractLinks, linkGraph, urlKey, type PageLinks } from '../src/lib/seo/links.ts';
import { ownedDomain } from '../src/lib/seo/match.ts';
import { auditPage, parseRobots, parseSitemap } from '../src/lib/seo/audit.ts';
import { httpUrl } from '../src/lib/url.ts';
import { accessToken, credentialEmail, historyStart, parseCredentials, searchAnalytics, totalsOf, windows, withPrevious, type GoogleCredentials } from '../src/lib/seo/gsc.ts';
import { datasetCollectionTimes } from '../src/lib/report-freshness.ts';

const STEPS = ['audit', 'search-console'] as const;
type Step = (typeof STEPS)[number];
const CRAWL_LIMIT = 300;
/** Paginated list URLs (`?…_page=2`) fetched for their links per crawl. */
const PAGED_LIMIT = 200;
/** Distinct off-site URLs checked for broken links per crawl. */
const EXTERNAL_LINK_LIMIT = 300;
const UA = 'ARR-Intelligence-Hub-Audit/0.1 (+https://alwaysreadyrepair.com)';

const HUB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(HUB, '.seo');

// ── Arguments ──
const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const value = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
if (flag('help')) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0]);
  process.exit(0);
}
const only = value('only')?.split(',').map((s) => s.trim()) as Step[] | undefined;
const bad = only?.filter((s) => !(STEPS as readonly string[]).includes(s));
if (bad?.length) fail(`Unknown step(s): ${bad.join(', ')}. Steps: ${STEPS.join(', ')}.`);
const dryRun = flag('dry-run');
const steps = new Set<Step>(only ?? STEPS);

// Search Console is free and needs its own credentials. A full refresh without them skips it; asking for it with
// --only makes a missing key an error.
const gscKey = process.env.GSC_SERVICE_ACCOUNT?.trim();
const gscProperty = process.env.GSC_PROPERTY?.trim() || GSC_PROPERTY;
const gscSkipped = !gscKey && steps.has('search-console');
if (gscSkipped) {
  if (only?.includes('search-console')) fail('No GSC_SERVICE_ACCOUNT. Set it to a service-account JSON key (or the path to one) in .env. See the header of this script.');
  steps.delete('search-console');
}

function fail(msg: string): never {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
}
const log = (msg: string) => console.log(msg);

log(`SEO refresh: ${[...steps].join(', ') || 'nothing to run'}`);
if (gscSkipped) log("  search-console  skipped (no GSC_SERVICE_ACCOUNT); the last snapshot's data is kept");
if (dryRun) process.exit(0);

// ── State ──
const prev: SeoSnapshot | null = existsSync(join(OUT, 'snapshot.json')) ? (JSON.parse(readFileSync(join(OUT, 'snapshot.json'), 'utf8')) as SeoSnapshot) : null;
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
const failures: string[] = [];
const succeeded = new Set<Step>();

async function step<T>(name: Step, fn: () => Promise<T>): Promise<T | null> {
  if (!steps.has(name)) return null;
  const t0 = Date.now();
  log(`\n▶ ${name}`);
  try {
    const out = await fn();
    succeeded.add(name);
    log(`✓ ${name} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    return out;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    failures.push(`${name}: ${msg}`);
    log(`✖ ${name} failed: ${msg}. Keeping the previous snapshot's ${name} data.`);
    return null;
  }
}

/** Runs `fn` over `xs` with a small concurrency limit, logging progress. */
async function pool<T, R>(xs: T[], limit: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(limit, xs.length) }, async () => {
    while (next < xs.length) {
      const i = next++;
      out[i] = await fn(xs[i]!, i);
      if (++done % 10 === 0 || done === xs.length) process.stdout.write(`  ${done}/${xs.length}\r`);
    }
  }));
  process.stdout.write('\n');
  return out;
}

// ── Audit (free) ──
async function fetchText(url: string, redirect: RequestRedirect = 'follow') {
  const res = await fetch(url, { redirect, headers: { 'User-Agent': UA, Accept: 'text/html,application/xml,text/plain;q=0.9,*/*;q=0.5' }, signal: AbortSignal.timeout(20_000) });
  return { status: res.status, type: res.headers.get('content-type') ?? '', text: res.status < 300 ? await res.text() : '' };
}

async function runAudit(): Promise<SiteAudit> {
  const origin = `https://${SITE_DOMAIN}`;
  const issue = (code: string, severity: AuditIssue['severity'], message: string, aeo = false): AuditIssue => ({ code, severity, message, aeo });
  const siteIssues: AuditIssue[] = [];

  const robotsRes = await fetchText(`${origin}/robots.txt`).catch(() => ({ status: 0, type: '', text: '' }));
  const robotsPresent = robotsRes.status === 200 && !/html/i.test(robotsRes.type);
  const robots = robotsPresent ? parseRobots(robotsRes.text) : { blockedAiBots: [], sitemaps: [] };
  if (!robotsPresent) siteIssues.push(issue('robots-missing', 'low', 'No robots.txt.'));
  if (robots.blockedAiBots.length) siteIssues.push(issue('ai-bots-blocked', 'high', `robots.txt blocks ${robots.blockedAiBots.join(', ')}. Those engines can't read the site, so they can't quote or cite it.`, true));

  // Sitemaps: from robots.txt, else /sitemap.xml. Follow one level of sitemap index.
  const sitemapUrls = robots.sitemaps.length ? robots.sitemaps : [`${origin}/sitemap.xml`];
  const pageUrls = new Set<string>();
  let sitemapFound = false;
  for (const sm of sitemapUrls.slice(0, 3)) {
    const r = await fetchText(sm).catch(() => null);
    if (!r || r.status !== 200) continue;
    sitemapFound = true;
    const parsed = parseSitemap(r.text);
    if (parsed.isIndex) {
      for (const child of parsed.urls.slice(0, 10)) {
        const c = await fetchText(child).catch(() => null);
        if (c?.status === 200) for (const u of parseSitemap(c.text).urls) pageUrls.add(u);
      }
    } else for (const u of parsed.urls) pageUrls.add(u);
  }
  if (!sitemapFound) siteIssues.push(issue('sitemap-missing', 'medium', 'No sitemap found. Google finds new pages more slowly without one.'));
  else if (!robots.sitemaps.length) siteIssues.push(issue('sitemap-not-in-robots', 'low', 'robots.txt doesn\'t list the sitemap.'));

  const llms = await fetchText(`${origin}/llms.txt`).catch(() => null);
  const llmsTxt = !!llms && llms.status === 200 && !/html/i.test(llms.type) && llms.text.trim().length > 0;
  if (!llmsTxt) siteIssues.push(issue('llms-txt-missing', 'low', 'No /llms.txt. Optional, but it hands AI crawlers a plain summary of the business, services and area.', true));

  const sameSite = [...pageUrls].filter((u) => {
    if (!httpUrl(u)) return false;
    try {
      return ownedDomain(new URL(u).hostname, SITE_DOMAIN);
    } catch {
      return false;
    }
  });
  // Start from the homepage and the sitemap, then follow internal links, wave by wave: pages reachable only by
  // links are found too, and every page's links are known for the link checks. urlKey() makes www and bare-domain
  // URLs one page.
  const seen = new Set<string>();
  const fresh = (u: string) => !seen.has(urlKey(u)) && (seen.add(urlKey(u)), true);
  let queue = [`${origin}/`, ...sameSite].filter(fresh);
  const crawled: { page: AuditPage; links: PageLinks | null }[] = [];
  // Paginated lists (`?6767375d_page=2`) are fetched for their links only and those links count as links from the
  // page without the query, so a post listed on page 2 of the blog isn't reported as an orphan. They aren't audited
  // as pages of their own: they'd only repeat the first page's title and findings.
  const pagedSeen = new Set<string>();
  let pagedFetched = 0;
  const mergePaged = async (urls: string[]) => {
    let next = urls.filter((u) => !pagedSeen.has(urlKey(u)) && (pagedSeen.add(urlKey(u)), true));
    while (next.length && pagedFetched < PAGED_LIMIT) {
      const batch = next.slice(0, PAGED_LIMIT - pagedFetched);
      pagedFetched += batch.length;
      const found = await pool(batch, 4, async (url) => {
        const r = await fetchText(url, 'manual').catch(() => null);
        return r && r.status < 300 && /html/i.test(r.type) ? { url, links: extractLinks(r.text, url, SITE_DOMAIN) } : null;
      });
      for (const f of found) {
        const base = f && crawled.find((c) => urlKey(c.page.url) === urlKey(f.url.replace(/\?.*$/, '')));
        if (!f || !base?.links) continue;
        const merge = (a: string[], b: string[]) => [...new Map([...a, ...b].map((u) => [urlKey(u), u])).values()];
        base.links.internal = merge(base.links.internal, f.links.internal);
        base.links.external = [...new Set([...base.links.external, ...f.links.external])];
      }
      next = found.flatMap((f) => f?.links.paged ?? []).filter((u) => !pagedSeen.has(urlKey(u)) && (pagedSeen.add(urlKey(u)), true));
    }
  };
  log(`  ${pageUrls.size} sitemap URLs · crawling up to ${CRAWL_LIMIT} pages and following links`);
  while (queue.length && crawled.length < CRAWL_LIMIT) {
    const offset = crawled.length;
    const wave = await pool(queue.slice(0, CRAWL_LIMIT - offset), 4, async (url, i) => {
      const home = offset + i === 0;
      try {
        const r = await fetchText(url, home ? 'follow' : 'manual');
        const html = /html/i.test(r.type) || !r.type ? r.text : '';
        return { page: auditPage(url, r.status, html, { home }), links: r.status < 300 && html ? extractLinks(html, url, SITE_DOMAIN) : null };
      } catch (err) {
        const page: AuditPage = { url, status: 0, title: null, metaDescription: null, h1Count: 0, wordCount: 0, canonical: null, noindex: false, schemaTypes: [], issues: [issue('fetch-failed', 'high', `Couldn't fetch: ${err instanceof Error ? err.message : String(err)}`)] };
        return { page, links: null };
      }
    });
    crawled.push(...wave);
    await mergePaged(wave.flatMap((c) => c.links?.paged ?? []));
    queue = wave.flatMap((c) => c.links?.internal ?? []).filter(fresh);
    if (queue.length) log(`  ${queue.length} more pages found by following links`);
    if (pagedFetched) log(`  ${pagedFetched} paginated list pages read for their links so far`);
  }
  const pages = crawled.map((c) => c.page);

  // Off-site links: one status check per distinct URL (HEAD, then GET where HEAD isn't allowed).
  const externalUrls = [...new Set(crawled.flatMap((c) => c.links?.external ?? []))].slice(0, EXTERNAL_LINK_LIMIT);
  log(`  checking ${externalUrls.length} external links`);
  const externalStatus = new Map(await pool(externalUrls, 6, async (url) => {
    const check = (method: string) => fetch(url, { method, redirect: 'follow', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10_000) }).then((r) => (r.body?.cancel().catch(() => {}), r.status));
    try {
      const status = await check('HEAD');
      return [url, status === 403 || status === 405 || status === 501 ? await check('GET') : status] as const;
    } catch {
      return [url, 0] as const;
    }
  }));
  const graph = linkGraph(crawled.map((c) => ({ url: c.page.url, status: c.page.status, links: c.links })), {
    home: `${origin}/`, sitemap: new Set(sameSite.map(urlKey)), external: externalStatus
  });
  for (const p of pages) {
    const found = graph.get(p.url);
    if (!found) continue;
    p.inlinks = found.inlinks;
    p.inSitemap = found.inSitemap;
    p.issues.push(...found.issues);
  }

  // Duplicate titles across pages compete with each other.
  const byTitle = new Map<string, AuditPage[]>();
  for (const p of pages) if (p.title) byTitle.set(p.title, [...(byTitle.get(p.title) ?? []), p]);
  for (const group of byTitle.values()) if (group.length > 1) for (const p of group) p.issues.push(issue('title-duplicate', 'medium', 'Same title as another page; Google may pick the wrong one to rank.'));

  return {
    crawledAt: new Date().toISOString(), pagesCrawled: pages.length, pagesInSitemap: sitemapFound ? pageUrls.size : null,
    robots: { present: robotsPresent, blockedAiBots: robots.blockedAiBots, sitemapListed: robots.sitemaps.length > 0 },
    externalLinksChecked: externalUrls.length, llmsTxt, siteIssues, pages
  };
}

// ── Search Console (free) ──
// A service-account key or a saved login from `npm run gsc:login`, inline or as a file path.
function gscCredentials(): GoogleCredentials {
  const key = gscKey!;
  if (key.startsWith('{')) return parseCredentials(key);
  const path = resolve(HUB, key.replace(/^~(?=\/)/, homedir()));
  if (!existsSync(path)) throw new Error(`GSC_SERVICE_ACCOUNT points at ${path}, which doesn't exist.`);
  return parseCredentials(readFileSync(path, 'utf8'));
}

async function runSearchConsole(): Promise<SearchConsoleData> {
  const creds = gscCredentials();
  const token = await accessToken(creds);
  const q = (body: Parameters<typeof searchAnalytics>[2]) => searchAnalytics(token, gscProperty, body, fetch, credentialEmail(creds));

  // Google lags 2–3 days; the last day it returns is the end of the window.
  const daily = (await q({ startDate: historyStart(today), endDate: today, dimensions: ['date'], rowLimit: 1000 }))
    .map((r) => ({ date: r.keys[0]!, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const end = daily.at(-1)?.date;
  if (!end) throw new Error(`Search Console returned no data for ${gscProperty} in the last 16 months.`);
  const { period, previous } = windows(end, GSC_WINDOW_DAYS);
  log(`  ${daily.length} days of history · window ${period.start} – ${period.end}`);

  const cur = { startDate: period.start, endDate: period.end };
  const before = { startDate: previous.start, endDate: previous.end };
  const [totalNow, totalBefore, queriesNow, queriesBefore, pagesNow, pagesBefore] = await Promise.all([
    q(cur), q(before),
    q({ ...cur, dimensions: ['query'], rowLimit: 1000 }), q({ ...before, dimensions: ['query'], rowLimit: 5000 }),
    q({ ...cur, dimensions: ['page'], rowLimit: 250 }), q({ ...before, dimensions: ['page'], rowLimit: 1000 })
  ]);
  return {
    property: gscProperty, fetchedAt: new Date().toISOString(), period, previous,
    totals: { current: totalsOf(totalNow), previous: totalsOf(totalBefore) },
    daily,
    queries: withPrevious('query', queriesNow, queriesBefore),
    pages: withPrevious('page', pagesNow, pagesBefore)
  };
}

// ── Run ──
const audit = await step('audit', runAudit);
const searchConsole = await step('search-console', runSearchConsole);

if (failures.length) {
  log(`\n${failures.length} step(s) failed:\n  ${failures.join('\n  ')}`);
  process.exitCode = 1;
}
if (!succeeded.size) {
  log('\nNo SEO dataset was collected. The snapshot and history were kept unchanged.');
  process.exit(1);
}

// ── Write ──
const takenAt = new Date().toISOString();
const snapshot: SeoSnapshot = {
  version: 1,
  takenAt,
  collectedAt: datasetCollectionTimes<SeoDataset>(prev, {
    audit: !!prev?.audit,
    'search-console': !!prev?.searchConsole,
    rankings: !!prev?.rankings.length,
    local: !!prev?.local.length,
    ai: !!prev?.ai.length
  }, succeeded, takenAt),
  // The tracking collector owns the targets once it has run; before that, the list in targets.ts.
  targets: prev?.targets ?? { domain: SITE_DOMAIN, brand: BRAND, markets: MARKETS, keywords: KEYWORDS, prompts: PROMPTS, engines: ENGINES, competitors: [], rankDepth: 10, devices: DEVICES, directories: NOT_COMPETITORS },
  rankings: prev?.rankings ?? [],
  local: prev?.local ?? [],
  ai: prev?.ai ?? [],
  audit: audit ?? prev?.audit ?? null,
  searchConsole: searchConsole ?? prev?.searchConsole ?? null,
  performance: prev?.performance,
  spend: prev?.spend ?? []
};
// Collectors still running an older image (Search Console, site performance, SerpApi) reject an SEO snapshot without
// these two lists, which DataForSEO used to fill. The Hub no longer reads them; keep them empty until those collectors
// move to a current image.
const json = JSON.stringify({ ...snapshot, keywords: [], competitors: [] });
mkdirSync(join(OUT, 'history'), { recursive: true });
writeFileSync(join(OUT, 'snapshot.json'), json);
writeFileSync(join(OUT, 'history', `${today}.json`), json);
log(`\nWrote .seo/snapshot.json (${(json.length / 1024).toFixed(0)} KB).`);
log('For local review, run the Hub with SNAPSHOT_STORE=local and SEO_DATA_SOURCE=snapshot.');
