/* CSV downloads for the position-tracking reports. Each takes the same query string as its page, so the file holds
 * exactly the rows on screen (all pages of them). Read-only, like everything else in the Hub. */
import type { APIRoute } from 'astro';
import { loadTracking } from '../../../lib/seo/page.ts';
import { cannibalization, ourUrls, pageStats, tagStats, targetStats, toCsv } from '../../../lib/seo/tracking.ts';
import { deviceText, domainTable, rankTable, readDomainQuery, readRankQuery } from '../../../lib/seo/tables.ts';

const REPORTS = ['rankings', 'pages', 'cannibalization', 'tags', 'locations', 'competitors'] as const;
type Report = (typeof REPORTS)[number];

const r2 = (n: number | null | undefined) => (n == null ? null : Math.round(n * 100) / 100);

export const GET: APIRoute = async ({ params, url, locals }) => {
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
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="arr-seo-${report}-${p.to}.csv"`,
      'Cache-Control': 'no-store'
    }
  });
};
