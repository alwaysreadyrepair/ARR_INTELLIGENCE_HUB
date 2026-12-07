/* SEO and AEO domain models: the fourth data family, next to property facts, weather and demand.
 *
 * It comes from search engines and AI answer engines (through DataForSEO) and from a crawl of ARR's own site, and
 * refreshes weekly. It is never written onto property, weather or demand records. A `SeoMarket` names a city for
 * search purposes only; it is not a coverage area or a weather area.
 *
 * Much of the shape follows OpenSEO (github.com/every-app/open-seo, MIT), trimmed to one site and one company. */

import type { ISODate, ISODateTime } from './types.ts';

/** A service line, used to group keywords and prompts. */
export type SeoService = 'furnace' | 'ac' | 'heat-pump' | 'boiler' | 'maintenance' | 'emergency' | 'general';

/** A city we track search results in. `locationName` is DataForSEO's spelling; `lat`/`lon` place the map-pack
 *  search at the city centre. */
export interface SeoMarket {
  id: string;
  city: string;
  locationName: string;
  lat: number;
  lon: number;
}

export interface TrackedKeyword {
  keyword: string;
  service: SeoService;
  /** Free-form labels (money, near-me, city-core…). A keyword can carry several; reports roll up by tag. */
  tags?: string[];
  /** Market ids this keyword is checked in. Omitted = every market. A keyword with the city in it
   *  ("ac repair orland park") only needs its own market. */
  markets?: string[];
}

/** Google result pages differ by device; each device is its own rank check (and its own charge). */
export type SeoDevice = 'desktop' | 'mobile';

/** An AI answer engine. `google_ai_overview` comes from the same Google SERP as the rank check; `google_ai_mode` is
 *  Google's AI Mode results page. */
export type AiEngine = 'chatgpt' | 'perplexity' | 'gemini' | 'claude' | 'google_ai_overview' | 'google_ai_mode';

/** A question a homeowner might ask an AI assistant. Unbranded on purpose: a prompt that names ARR proves nothing. */
export interface AiPrompt {
  id: string;
  text: string;
  service: SeoService;
  /** The tracked keyword this prompt is the AI-assistant version of, so rankings and AI answers line up. */
  keyword?: string;
}

/** A dated remark shown on the trend charts: a site launch, a GBP change, an algorithm update. */
export interface SeoNote {
  date: ISODate;
  text: string;
}

/** A company we compare against. `own` marks ARR. `names` are the spellings an AI answer might use. */
export interface SeoBrand {
  domain: string;
  name: string;
  names: string[];
  own: boolean;
}

/** Everything the refresh tracks. Live mode reads it from src/data/seo/targets.ts; competitors are discovered
 *  from the search results, not typed in. */
export interface SeoTargets {
  domain: string;
  brand: SeoBrand;
  markets: SeoMarket[];
  keywords: TrackedKeyword[];
  prompts: AiPrompt[];
  engines: AiEngine[];
  competitors: SeoBrand[];
  /** How deep the organic check looks. A position past this is reported as not ranked. */
  rankDepth: number;
  /** Devices each rank check runs on. Older snapshots have none: desktop only. */
  devices?: SeoDevice[];
  /** Directories and marketplaces (Yelp, Angi…): shown on the results pages, never counted as contractors. */
  directories?: string[];
  /** Collector for the organic, city-centre Maps and Google AI Overview series in this snapshot. */
  trackingProvider?: 'serpapi';
}

/** A domain's best organic position on one results page. */
export interface SerpResult {
  domain: string;
  position: number;
}

/** One organic Google result for a keyword in a city on one date. `position` counts organic results only (what a
 *  person counts down the page); null means ARR wasn't within `SeoTargets.rankDepth` results. */
export interface RankObservation {
  date: ISODate;
  keyword: string;
  marketId: string;
  /** Missing on rows from before devices were tracked: those are desktop. */
  device?: SeoDevice;
  position: number | null;
  url: string | null;
  /** The best-placed competitor above ARR, if any. */
  topCompetitor: { domain: string; position: number } | null;
  /** SERP features shown for the query, e.g. local_pack, ai_overview, people_also_ask. */
  features: string[];
  /** ARR is one of the three businesses in the local pack on the results page. */
  inLocalPack: boolean;
  /** Every ARR page in the organic results, best first. Two or more is cannibalization. */
  urls?: { url: string; position: number }[];
  /** The best position of each domain in the top `RESULTS_KEPT` organic results (ARR included), best first. */
  results?: SerpResult[];
  /** SERP features on the page that show ARR (in the local pack, cited in the AI Overview, a PAA answer…). */
  owned?: string[];
}

/** Google Maps result for a keyword searched from a city centre. */
export interface LocalPackResult {
  date: ISODate;
  keyword: string;
  marketId: string;
  /** ARR's position in the Maps list; null when it isn't in the first 20. */
  position: number | null;
  topThree: { title: string; domain: string | null; rating: number | null; reviews: number | null }[];
}

/** One AI engine's answer to one prompt on one date, already matched against ARR and the competitors. */
export interface AiAnswer {
  date: ISODate;
  promptId: string;
  engine: AiEngine;
  /** False when the engine gave no answer (or Google showed no AI Overview). */
  answered: boolean;
  /** ARR named in the answer text. */
  mentioned: boolean;
  /** The answer cites a page on alwaysreadyrepair.com. */
  cited: boolean;
  /** 1-based order of ARR among the brands the answer names; null if not named. */
  mentionRank: number | null;
  /** Domains of the competitors named in the answer. */
  competitorsMentioned: string[];
  citedDomains: string[];
  /** Up to ~400 characters around ARR's first mention, or the start of the answer. */
  excerpt: string;
  /** How the answer was fetched: through DataForSEO, or straight from the engine's own API. Missing in older
   *  snapshots, which were all DataForSEO. */
  via?: 'dataforseo' | 'openai' | 'anthropic' | 'serpapi';
  /** The model that answered, when known. */
  model?: string | null;
}

/** One search point of the map-pack grid. Row 0 is the north edge, column 0 the west edge. `marketId` is the
 *  nearest tracked city, for labels and roll-ups only. */
export interface GridPoint {
  row: number;
  col: number;
  lat: number;
  lon: number;
  marketId: string;
}

/** Google Maps searched for a keyword from one grid point on one date. Carries its own point, so a refresh with a
 *  different grid doesn't break the history. */
export interface GridResult extends GridPoint {
  date: ISODate;
  keyword: string;
  /** ARR's position in the Maps list; null when it isn't in the first 20. */
  position: number | null;
  /** The business Google lists first from this point. */
  leader: { title: string; domain: string | null } | null;
}

export interface KeywordMetric {
  keyword: string;
  service: SeoService;
  /** Average monthly Google searches in the Chicago market. */
  searchVolume: number | null;
  cpc: number | null;
  /** Google Ads competition: LOW / MEDIUM / HIGH. */
  competition: 'LOW' | 'MEDIUM' | 'HIGH' | null;
  /** The last 12 months, oldest first. */
  monthly: { month: string; volume: number }[];
  /** Average monthly Google searches across the US. */
  nationalVolume?: number | null;
  /** What the searcher wants, per DataForSEO Labs. */
  intent?: KeywordIntent | null;
  /** 0–100: how hard the US top 10 is to break into, per DataForSEO Labs. */
  difficulty?: number | null;
}

export type KeywordIntent = 'informational' | 'navigational' | 'commercial' | 'transactional';

/** A domain's search footprint, from DataForSEO Labs and the backlinks index. */
export interface CompetitorProfile {
  domain: string;
  name: string;
  own: boolean;
  /** Keywords the domain ranks for in the US top 100. */
  organicKeywords: number | null;
  /** Estimated monthly organic visits (DataForSEO's "etv"). An estimate, not analytics. */
  estTraffic: number | null;
  top3Keywords: number | null;
  referringDomains: number | null;
  backlinks: number | null;
  /** How many tracked keyword × city searches the domain shows up in (top 10), from our own rank checks. */
  trackedAppearances: number;
}

export type AuditSeverity = 'high' | 'medium' | 'low';

export interface AuditIssue {
  code: string;
  severity: AuditSeverity;
  message: string;
  /** Matters mainly for AI answer engines (structured data, crawler access, answerable content). */
  aeo: boolean;
}

export interface AuditPage {
  url: string;
  status: number;
  title: string | null;
  metaDescription: string | null;
  h1Count: number;
  wordCount: number;
  canonical: string | null;
  noindex: boolean;
  schemaTypes: string[];
  /** Distinct other crawled pages linking here. Older snapshots have none. */
  inlinks?: number;
  /** Listed in the sitemap, rather than found only by following links. Older snapshots have none. */
  inSitemap?: boolean;
  issues: AuditIssue[];
}

export interface SiteAudit {
  crawledAt: ISODateTime;
  /** Pages fetched / pages listed in the sitemap. */
  pagesCrawled: number;
  pagesInSitemap: number | null;
  robots: { present: boolean; blockedAiBots: string[]; sitemapListed: boolean };
  llmsTxt: boolean;
  /** Distinct off-site URLs whose status was checked for broken links. Older snapshots have none. */
  externalLinksChecked?: number;
  /** Site-wide findings (robots, llms.txt, sitemap). Page findings live on each page. */
  siteIssues: AuditIssue[];
  pages: AuditPage[];
}

/** What a refresh cost, by area. Recorded from DataForSEO's own per-task cost field. */
export interface SeoSpend {
  date: ISODate;
  /** `openai` and `anthropic` are AI answers asked directly; `ai` is the ones asked through DataForSEO. */
  area: 'rankings' | 'local' | 'grid' | 'ai' | 'openai' | 'anthropic' | 'keywords' | 'competitors';
  calls: number;
  usd: number;
}

/** Clicks, impressions, click-through rate and average position, as Google Search Console reports them. `ctr` is a
 *  0–1 ratio; `position` is the impression-weighted average (1 = top). */
export interface GscMetrics {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

/** One search term (or one page) over the current period, with the same numbers for the period before. `prev` is
 *  null when it had no impressions then. */
export interface GscQueryRow extends GscMetrics {
  query: string;
  prev: GscMetrics | null;
}
export interface GscPageRow extends GscMetrics {
  page: string;
  prev: GscMetrics | null;
}

/** What Google measured for ARR's own site, from the Search Console API: real clicks and impressions, not
 *  estimates. Google reports with a 2–3 day lag and keeps 16 months. Rare search terms are hidden for privacy, so the
 *  query rows add up to less than `totals`. Replaced (not merged) on each refresh, since Google keeps the history. */
export interface SearchConsoleData {
  /** The Search Console property, e.g. `sc-domain:alwaysreadyrepair.com`. */
  property: string;
  fetchedAt: ISODateTime;
  /** The comparison windows: the last `days` days with data, and the same number of days before. */
  period: { start: ISODate; end: ISODate; days: number };
  previous: { start: ISODate; end: ISODate };
  /** Whole-site totals for each window, hidden search terms included. */
  totals: { current: GscMetrics; previous: GscMetrics };
  /** Whole-site numbers per day, up to 16 months, oldest first. */
  daily: (GscMetrics & { date: ISODate })[];
  /** Top search terms and pages in the current window, by clicks then impressions. */
  queries: GscQueryRow[];
  pages: GscPageRow[];
}

export interface LighthouseResult {
  url: string;
  device: 'mobile' | 'desktop';
  score: number;
  lcpMs: number | null;
  cls: number | null;
  blockingMs: number | null;
}

export interface WebVitalsResult {
  device: 'all' | 'mobile' | 'desktop';
  metrics: {
    firstDate: ISODate;
    lastDate: ISODate;
    lcpMs: number | null;
    inpMs: number | null;
    cls: number | null;
  } | null;
}

export interface SitePerformance {
  lighthouseFetchedAt: ISODateTime | null;
  cruxFetchedAt: ISODateTime | null;
  origin: string;
  lighthouse: LighthouseResult[];
  crux: WebVitalsResult[];
}

export const SEO_DATASETS = ['audit', 'search-console', 'rankings', 'local', 'grid', 'ai', 'keywords', 'competitors'] as const;
export type SeoDataset = (typeof SEO_DATASETS)[number];

/** The whole SEO dataset, as the refresh script writes it and the snapshot repository reads it. History is kept
 *  inside: rankings, local and AI rows carry their own date. */
export interface SeoSnapshot {
  version: 1;
  takenAt: ISODateTime;
  /** Last successful collection by dataset. Older snapshots have only takenAt. */
  collectedAt?: Partial<Record<SeoDataset, ISODateTime>>;
  targets: SeoTargets;
  rankings: RankObservation[];
  local: LocalPackResult[];
  /** Missing in snapshots written before the grid step existed. */
  grid?: GridResult[];
  ai: AiAnswer[];
  keywords: KeywordMetric[];
  competitors: CompetitorProfile[];
  audit: SiteAudit | null;
  /** Missing in snapshots written before the Search Console step existed. */
  searchConsole?: SearchConsoleData | null;
  performance?: SitePerformance;
  spend: SeoSpend[];
  /** Chart notes carried in the snapshot (mock mode). Live notes come from src/data/seo/notes.ts. */
  notes?: SeoNote[];
}
