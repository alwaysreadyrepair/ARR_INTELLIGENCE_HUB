import type { LocalPackResult, RankObservation } from '../../domain/seo.ts';
import { citationsFrom, ownedDomain, type ParsedAiAnswer } from './match.ts';

interface Placements {
  position: number;
  link?: string;
  website?: string;
  title?: string;
  rating?: number;
  reviews?: number;
}

interface TextBlock {
  snippet?: string;
  list?: TextBlock[];
  text_blocks?: TextBlock[];
}

interface Overview {
  text_blocks?: TextBlock[];
  references?: { link: string; title?: string }[];
  page_token?: string;
}

interface SearchResponse {
  error?: string;
  search_metadata?: { status?: string };
  organic_results?: Placements[];
  local_results?: Placements[] | { places?: Placements[] };
  ai_overview?: Overview;
  related_questions?: unknown[];
}

interface Account {
  account_status?: string;
  plan_id?: string;
  plan_monthly_price?: number;
  plan_searches_left?: number;
  plan_renewal_date?: string | null;
  this_month_usage?: number;
  this_hour_searches?: number;
  last_hour_searches?: number;
  account_rate_limit_per_hour?: number;
}

const FREE_HOURLY_LIMIT = 50;

interface Quota {
  renewalDate: string | null;
  remaining: number | null;
  used: number | null;
}

export function readSerpApiQuota(account: Account): Quota {
  const count = (value: number | undefined) => value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : null;
  return {
    renewalDate: typeof account.plan_renewal_date === 'string' ? account.plan_renewal_date.trim() || null : null,
    remaining: count(account.plan_searches_left),
    used: count(account.this_month_usage)
  };
}

export function serpApiQuotaChange(before: Quota, after: Quota): number | null {
  if (!before.renewalDate || before.renewalDate !== after.renewalDate) return null;
  if (before.remaining === null || after.remaining === null || before.used === null || after.used === null) return null;
  const used = after.used - before.used;
  return used >= 0 && used === before.remaining - after.remaining ? used : null;
}

export function checkFreePlan(account: Account, count: number): void {
  if (account.account_status !== 'Active' || account.plan_id !== 'free' || account.plan_monthly_price !== 0) {
    throw new Error('An active SerpApi Free plan is required.');
  }
  const monthly = account.plan_searches_left ?? 0;
  const hourly = Math.min(FREE_HOURLY_LIMIT, account.account_rate_limit_per_hour ?? 0);
  const used = (account.this_hour_searches ?? hourly) + (account.last_hour_searches ?? hourly);
  if (!Number.isSafeInteger(monthly) || monthly < count) throw new Error(`SerpApi Free has fewer than ${count} monthly searches left.`);
  if (!Number.isSafeInteger(hourly - used) || hourly - used < count) throw new Error(`SerpApi Free has fewer than ${count} hourly searches available.`);
}

export function serpApi(secret: string, request = fetch) {
  async function get<T>(path: '/account.json' | '/search.json', params: Record<string, string> = {}): Promise<T> {
    const url = new URL(path, 'https://serpapi.com');
    url.search = new URLSearchParams({ ...params, api_key: secret }).toString();
    const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) }).catch(() => {
      throw new Error(`SerpApi ${params.engine ?? 'account'} request failed.`);
    });
    if (!response.ok) throw new Error(`SerpApi ${params.engine ?? 'account'} returned HTTP ${response.status}.`);
    return response.json().catch(() => { throw new Error('SerpApi returned invalid JSON.'); }) as Promise<T>;
  }
  return {
    account: () => get<Account>('/account.json'),
    async search(engine: 'google' | 'google_maps' | 'google_ai_overview', params: Record<string, string>) {
      const response = await get<SearchResponse>('/search.json', { ...params, engine });
      if (response.error || response.search_metadata?.status !== 'Success') throw new Error(`SerpApi ${engine} did not return a successful search.`);
      return response;
    },
    /** Any engine, as untyped JSON; for the listings refresh, whose parsers check every field themselves. */
    async raw(engine: 'google_maps' | 'google_maps_reviews' | 'yelp' | 'bing_maps', params: Record<string, string>) {
      const response = await get<Record<string, unknown> & { error?: string; search_metadata?: { status?: string } }>('/search.json', { ...params, engine });
      if (response.error || response.search_metadata?.status !== 'Success') throw new Error(`SerpApi ${engine} did not return a successful search.`);
      return response;
    }
  };
}

function urlOf(value: string | undefined): URL | null {
  try {
    const url = new URL(value ?? '');
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

const domainOf = (url: URL | null) => url?.hostname.toLowerCase().replace(/^www\./, '') ?? null;

export function organicRows(response: SearchResponse, ownDomain: string): Omit<RankObservation, 'date' | 'keyword' | 'marketId' | 'device'> {
  const organic = response.organic_results ?? [];
  if (!organic.length || organic.some((row, index) => row?.position !== index + 1 || !urlOf(row.link))) {
    throw new Error('SerpApi did not return a contiguous Google organic results page.');
  }
  const byDomain = new Map<string, number>();
  const urls: { url: string; position: number }[] = [];
  for (const row of organic) {
    const url = urlOf(row.link)!;
    const own = ownedDomain(url.hostname, ownDomain);
    const domain = own ? ownDomain : domainOf(url)!;
    if (!byDomain.has(domain)) byDomain.set(domain, row.position);
    if (own) urls.push({ url: url.href, position: row.position });
  }
  const results = [...byDomain].map(([domain, position]) => ({ domain, position }));
  const first = urls[0];
  const localPack = Array.isArray(response.local_results) ? response.local_results : response.local_results?.places ?? [];
  const features = [localPack.length && 'local_pack', response.ai_overview && 'ai_overview', response.related_questions?.length && 'people_also_ask'].filter((feature): feature is string => Boolean(feature));
  return {
    position: first?.position ?? null,
    url: first?.url ?? null,
    topCompetitor: results.find(row => row.domain !== ownDomain && row.position < (first?.position ?? Infinity)) ?? null,
    features,
    inLocalPack: localPack.some(row => ownedDomain(domainOf(urlOf(row.website)) ?? '', ownDomain) || row.title?.trim().toLowerCase() === 'always ready repair'),
    urls,
    results
  };
}

export function mapsRows(response: SearchResponse, ownDomain: string): Omit<LocalPackResult, 'date' | 'keyword' | 'marketId'> {
  const rows = Array.isArray(response.local_results) ? response.local_results : [];
  if (rows.length !== 20 || rows.some((row, index) => row?.position !== index + 1 || !row.title?.trim())) {
    throw new Error('SerpApi did not return all 20 first-page Google Maps positions.');
  }
  const own = rows.find(row => ownedDomain(domainOf(urlOf(row.website)) ?? '', ownDomain) || row.title?.trim().toLowerCase() === 'always ready repair');
  return {
    position: own?.position ?? null,
    topThree: rows.slice(0, 3).map(row => ({ title: row.title!, domain: domainOf(urlOf(row.website)), rating: row.rating ?? null, reviews: row.reviews ?? null }))
  };
}

export function overviewAnswer(overview: Overview | undefined): ParsedAiAnswer {
  if (!overview) return { text: '', citations: [] };
  const blockText = (blocks: TextBlock[]): string[] => blocks.flatMap(block => [block.snippet?.trim() ?? '', ...blockText(block.list ?? []), ...blockText(block.text_blocks ?? [])]).filter(Boolean);
  const text = blockText(overview.text_blocks ?? []).join('\n');
  if (!text) throw new Error('SerpApi did not return the Google AI Overview text.');
  return { text, citations: citationsFrom((overview.references ?? []).map(ref => ({ url: ref.link, title: ref.title }))) };
}
