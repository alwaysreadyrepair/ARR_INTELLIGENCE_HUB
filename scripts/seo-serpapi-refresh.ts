import { readFile, rename, writeFile } from 'node:fs/promises';
import { AI_SEARCH_LOCATION, GRID, marketsFor } from '../src/data/seo/targets.ts';
import type { AiAnswer, LocalPackResult, RankObservation, SeoDataset, SeoSnapshot } from '../src/domain/seo.ts';
import { datasetCollectionTimes } from '../src/lib/report-freshness.ts';
import { matchAnswer } from '../src/lib/seo/match.ts';
import { checkFreePlan, mapsRows, organicRows, overviewAnswer, readSerpApiQuota, serpApi, serpApiQuotaChange } from '../src/lib/seo/serpapi.ts';
import { keepDates } from '../src/lib/seo/tracking.ts';

const snapshotFile = '.seo/snapshot.json';
const keywords = new Set(['furnace repair', 'hvac company', 'heat pump installation']);
const testedPrompt = {
  id: 'furnace-cost-orland-park',
  text: 'how much does furnace replacement cost in Orland Park Illinois',
  keyword: 'furnace replacement',
  service: 'furnace'
} as const;

async function collect<T, R>(jobs: T[], run: (job: T) => Promise<R>): Promise<R[]> {
  const rows: R[] = [];
  for (let i = 0; i < jobs.length; i += 4) {
    const results = await Promise.allSettled(jobs.slice(i, i + 4).map(run));
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
      rows.push(result.value);
    }
  }
  return rows;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--dry-run')) throw new Error('Usage: node scripts/seo-serpapi-refresh.ts [--dry-run]');
  const snapshot = JSON.parse(await readFile(snapshotFile, 'utf8')) as SeoSnapshot;
  const targets = snapshot.targets;
  if (targets.trackingProvider !== 'serpapi' && (snapshot.rankings.length || snapshot.local.length || snapshot.ai.length)) {
    throw new Error('The snapshot already has another provider’s tracking history.');
  }

  const tracked = targets.keywords.filter(item => keywords.has(item.keyword));
  const rankJobs = tracked.flatMap(item => marketsFor(item).map(market => ({ keyword: item.keyword, market })));
  const markets = targets.markets;
  const prompts = [...targets.prompts.filter(prompt => prompt.id !== testedPrompt.id), testedPrompt];
  const cap = rankJobs.length + markets.length + 2 * prompts.length;
  if (!rankJobs.length || !markets.length || cap > 46) throw new Error('Targets fall outside the SerpApi initial collection scope.');
  console.log(`SerpApi Free: ${rankJobs.length} first-page desktop rank checks, ${markets.length} city-centre Maps checks, ${prompts.length} Google AI Overview prompts. Up to ${cap} searches.`);
  if (args.length) return;

  const key = process.env.SERPAPI_API_KEY?.trim();
  if (!key) throw new Error('Set SERPAPI_API_KEY using ARR’s Secrets Manager entry.');
  const api = serpApi(key);
  const account = await api.account();
  const before = readSerpApiQuota(account);
  console.log('SerpApi quota before collection', JSON.stringify(before));
  checkFreePlan(account, cap);

  try {
    const takenAt = new Date().toISOString();
    const date = new Date(takenAt).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
    const base = { gl: 'us', hl: 'en' };
    const search = (q: string, location: string, noCache = false) => api.search('google', { ...base, q, location, device: 'desktop', ...(noCache ? { no_cache: 'true' } : {}) });
    const isHome = (market: typeof markets[number]) => market.city === AI_SEARCH_LOCATION.city;
    const defaultMarket = markets.find(isHome) ?? markets[0]!;
    const ai = await collect(prompts, async (prompt): Promise<AiAnswer> => {
      const market = markets.find(item => prompt.text.toLowerCase().includes(item.city.toLowerCase())) ?? defaultMarket;
      const result = await search(prompt.text, market.locationName, true);
      const overview = result.ai_overview;
      const answer = overview?.page_token && !overview.text_blocks?.length
        ? overviewAnswer((await api.search('google_ai_overview', { page_token: overview.page_token })).ai_overview ?? { page_token: overview.page_token })
        : overviewAnswer(overview);
      return { date, promptId: prompt.id, engine: 'google_ai_overview', via: 'serpapi', ...matchAnswer(answer, targets.brand, targets.competitors) };
    });
    if (!ai.some(answer => answer.answered)) throw new Error('Google returned no AI Overview text across the tracked prompts. No snapshot was published.');
    const rankings = await collect(rankJobs, async ({ keyword, market }): Promise<RankObservation> => ({
      date, marketId: market.id, keyword, device: 'desktop', ...organicRows(await search(keyword, market.locationName), targets.domain)
    }));
    const local = await collect(markets, async (market): Promise<LocalPackResult> => {
      const keyword = 'furnace repair';
      const result = await api.search('google_maps', { ...base, q: keyword, type: 'search', ll: `@${market.lat},${market.lon},${GRID.zoom}z` });
      return { date, keyword, marketId: market.id, ...mapsRows(result, targets.domain) };
    });

    function merge<T extends { date: string }>(previous: T[], current: T[]) {
      const rows = [...previous.filter(row => row.date !== date), ...current];
      const keep = new Set(keepDates([...new Set(rows.map(row => row.date))], date, 90, 52));
      return rows.filter(row => keep.has(row.date));
    }
    const updated: SeoSnapshot = {
      ...snapshot, takenAt,
      collectedAt: datasetCollectionTimes(snapshot, {
        audit: !!snapshot.audit,
        'search-console': !!snapshot.searchConsole,
        rankings: !!snapshot.rankings.length,
        local: !!snapshot.local.length,
        grid: !!snapshot.grid?.length,
        ai: !!snapshot.ai.length,
        keywords: !!snapshot.keywords.length,
        competitors: !!snapshot.competitors.length
      }, new Set<SeoDataset>(['rankings', 'local', 'ai']), takenAt),
      targets: {
        ...targets, trackingProvider: 'serpapi', rankDepth: 10, devices: ['desktop'],
        engines: ['google_ai_overview'], prompts
      },
      rankings: merge(snapshot.rankings, rankings), local: merge(snapshot.local, local), ai: merge(snapshot.ai, ai)
    };
    const tmp = `${snapshotFile}.${process.pid}`;
    await writeFile(tmp, JSON.stringify(updated));
    await rename(tmp, snapshotFile);
    console.log(`Collected ${rankings.length} Google ranking observations, ${local.length} Maps lists, and ${ai.filter(answer => answer.answered).length}/${ai.length} AI Overviews.`);
  } finally {
    const finalAccount = await api.account().catch(() => null);
    const after = finalAccount && readSerpApiQuota(finalAccount);
    console.log('SerpApi quota after collection', JSON.stringify({
      quota: after,
      accountSearchesUsedDuringCollection: after && serpApiQuotaChange(before, after)
    }));
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'SerpApi collection failed.');
  process.exitCode = 1;
});
