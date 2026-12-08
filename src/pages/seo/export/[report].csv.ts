/* CSV downloads from the protected SEO snapshot. Position-tracking exports respect the page filters. Search
 * Console exports contain the full collected query or page set for the displayed period. */
import type { APIRoute } from 'astro';
import { hasTrackerAnswers } from '../../../domain/aeo.ts';
import { loadTracking } from '../../../lib/seo/page.ts';
import { cannibalization, ourUrls, pageStats, tagStats, targetStats, toCsv } from '../../../lib/seo/tracking.ts';
import { deviceText, domainTable, rankTable, readDomainQuery, readRankQuery } from '../../../lib/seo/tables.ts';

const REPORTS = ['rankings', 'pages', 'cannibalization', 'tags', 'locations', 'competitors'] as const;
type Report = (typeof REPORTS)[number];

const r2 = (n: number | null | undefined) => (n == null ? null : Math.round(n * 100) / 100);
const csvDownload = (name: string, csv: string) => new Response(csv, {
  headers: {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${name}.csv"`,
    'Cache-Control': 'no-store'
  }
});

export const GET: APIRoute = async ({ params, url, locals }) => {
  if (params.report === 'competitor-watch') {
    const watch = await locals.repos.competitorWatch().catch(() => null);
    const wanted = [url.searchParams.get('wa'), url.searchParams.get('wb')];
    const months = (watch?.months ?? []).filter((m) => wanted.includes(m.month));
    if (!months.length) return new Response('No competitor watch for those months.', { status: 404 });
    return csvDownload(`arr-competitor-watch-${months.map((m) => m.month).join('-vs-')}`, toCsv(
      ['Month', 'Competitor', 'Domain', 'Named rival', 'Tracked searches in top 10', 'Tracked searches checked', 'Alongside ARR', 'AI answers naming it', 'AI answers in month', 'Google rating', 'Google reviews', 'Site pages read', 'Offer lines', 'Ad Library'],
      months.flatMap((m) => m.competitors.map((c) => [m.month, c.name, c.domain, c.named ? 'yes' : 'no', c.searches, c.trackedSearches, c.overlap, c.aiMentions, c.aiAnswered,
        c.rating, c.reviews, c.pages?.filter((p) => !p.error).length ?? null, c.pages?.flatMap((p) => p.offers).join(' | ') ?? null, c.adLibraryUrl]))
    ));
  }
  if (params.report === 'aeo-tracker') {
    const snapshot = await locals.repos.aeoTracker().catch(() => null);
    const run = snapshot?.runs.find((item) => item.date === url.searchParams.get('run') && hasTrackerAnswers(item));
    if (!run) return new Response('Tracker run not found.', { status: 404 });
    return csvDownload(`arr-aeo-${new Date(run.date).toISOString().slice(0, 10)}`, toCsv(
      ['Run timestamp', 'Engine', 'Language', 'City', 'Prompt', 'Sample', 'Status', 'Model', 'Named ARR', 'Cited ARR', 'Answer', 'Sources'],
      run.answers.map((row) => [run.date, row.engine, row.language, row.city, row.prompt, row.repeat, row.status,
        row.status === 'answered' ? row.model : null, row.status === 'answered' ? row.mentioned ? 'yes' : 'no' : null,
        row.status === 'answered' && row.cited !== null ? row.cited ? 'yes' : 'no' : null,
        row.status === 'answered' ? row.text : null, row.status === 'answered' ? row.sources.join(' ') : null])
    ));
  }
  if (params.report === 'search-console-queries' || params.report === 'search-console-pages') {
    const gsc = await locals.repos.seo.searchConsole().catch(() => null);
    if (!gsc) return new Response('No Search Console data loaded yet.', { status: 404 });
    const queries = params.report === 'search-console-queries';
    const rows = queries ? gsc.queries.map((row) => [row.query, row] as const) : gsc.pages.map((row) => [row.page, row] as const);
    const csv = toCsv(
      [queries ? 'Search term' : 'Page', 'Period start', 'Period end', 'Clicks', 'Impressions', 'CTR %', 'Average position', 'Previous clicks', 'Previous impressions', 'Previous CTR %', 'Previous average position'],
      rows.map(([label, row]) => [label, gsc.period.start, gsc.period.end, row.clicks, row.impressions, r2(row.ctr * 100), r2(row.position), row.prev?.clicks, row.prev?.impressions, row.prev ? r2(row.prev.ctr * 100) : null, r2(row.prev?.position)])
    );
    return csvDownload(`arr-${params.report}-${gsc.period.end}`, csv);
  }
  const report = params.report as Report;
  if (!(REPORTS as readonly string[]).includes(report)) return new Response('Unknown report.', { status: 404 });
  const d = await loadTracking(locals.repos.seo, url, { simulate: locals.simulate, now: locals.now });
  if (!d.t || !d.p) return new Response('No SEO data loaded yet.', { status: 404 });
  const { p, rows, vol, t, marketName } = d;
  const latest = rows.filter((r) => r.date === p.to);
  let csv: string;
  switch (report) {
    case 'rankings': {
      const q = readRankQuery(url);
      csv = toCsv(
        ['Keyword', 'City', 'Device', 'Tags', 'Intent', 'Difficulty', `Position ${p.from}`, `Position ${p.to}`, 'Change', 'Status', 'Visibility %', 'Visibility change (pts)', 'Est. traffic', 'Est. traffic change', 'Potential traffic', q.volume === 'national' ? 'US volume' : 'Chicago volume', 'CPC', 'URL', 'Best competitor above', 'Its position', 'SERP features', 'ARR in features'],
        rankTable(d, q).rows.map((x) => [x.keyword, marketName(x.marketId), deviceText(x.device), x.tags.join(' '), x.intent, x.difficulty, x.from, x.to, x.delta, x.status, r2(x.visibility * 100), r2(x.visDelta * 100), r2(x.traffic), r2(x.trafficDelta), r2(x.potential), x.keywordVolume, x.cpc, x.url, x.ahead?.domain, x.ahead?.position, x.features.join(' '), x.owned.join(' ')])
      );
      break;
    }
    case 'pages':
      csv = toCsv(['URL', 'Status', 'Tracking URL', 'Searches', 'Searches before', 'Est. traffic', 'Est. traffic before', 'Avg. position', 'Avg. position before', 'Volume'],
        pageStats(rows, p, vol).map((x) => [x.url, x.status, x.tracking ? 'yes' : 'no', x.searches, x.prevSearches, r2(x.traffic), r2(x.prevTraffic), r2(x.avgPosition), r2(x.prevAvgPosition), r2(x.volume)]));
      break;
    case 'cannibalization':
      csv = toCsv(['Keyword', 'City', 'Device', 'ARR page', 'Position'],
        cannibalization(latest, vol).affected.flatMap((r) => ourUrls(r).map((u) => [r.keyword, marketName(r.marketId), deviceText(r.device ?? 'desktop'), u.url, u.position])));
      break;
    case 'tags':
      csv = toCsv(['Tag', 'Keywords', 'Visibility %', 'Visibility before %', 'Est. traffic', 'Est. traffic before', 'Avg. position', 'Avg. position before', 'Chicago volume'],
        tagStats(rows, p, t, d.kwMetrics, vol).map((x) => [x.tag, x.keywords, r2(x.now.visibility * 100), r2(x.before.visibility * 100), r2(x.now.traffic), r2(x.before.traffic), r2(x.now.avgPosition), r2(x.before.avgPosition), x.volume]));
      break;
    case 'locations':
      csv = toCsv(['City', 'Device', 'Visibility %', 'Visibility before %', 'Avg. position', 'Top 3', 'Top 10', 'Searches'],
        targetStats(rows, p, vol).map((x) => [marketName(x.marketId), deviceText(x.device), r2(x.now.visibility * 100), r2(x.before.visibility * 100), r2(x.now.avgPosition), x.now.top3, x.now.top10, x.now.checks]));
      break;
    case 'competitors': {
      const q = readDomainQuery(url);
      csv = toCsv(['Domain', 'Kind', 'Visibility %', 'Visibility before %', 'Est. traffic', 'Searches present', 'Avg. position', 'Spread (±)', 'Top 3', 'Top 10', 'Top 20'],
        domainTable(d, q).map((x) => [x.domain, x.own ? 'ARR' : x.tracked ? 'tracked competitor' : x.directory ? 'directory' : 'other', r2(x.visibility * 100), r2(x.prevVisibility * 100), r2(x.traffic), x.searches, r2(x.avgPosition), r2(x.spread), x.top3, x.top10, x.top20]));
      break;
    }
  }
  return csvDownload(`arr-seo-${report}-${p.to}`, csv);
};
