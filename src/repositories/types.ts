/* Repository interfaces — the only way pages and components reach data.
 *
 * Components never import mock data or a database client. Pages call `Astro.locals.repos.<repo>.<method>()`,
 * wrapped in `load()` (src/lib/load.ts) so every panel gets an ok / empty / error / stale result it can render.
 * The mock implementations live in ./mock; Supabase implementations will satisfy the same interfaces (see README).
 *
 * All methods are read-only. Mutations (starting imports, resolving issues, rotating keys) are intentionally absent
 * from v1 — they arrive with real auth and an audit trail. */

import type {
  AuditEvent, CoverageArea, County, DataQualityIssue, DemandMetric, HeatingType, CentralAir, Basement, Stories,
  IngestionJob, ISODate, IssueKind, Project, Property, PropertyDetail, SourceId, WeatherAlert, WeatherArea,
  WeatherForecast, WeatherNormal, WeatherObservation
} from '../domain/types.ts';
import type {
  AiAnswer, AiEngine, CompetitorProfile, GridResult, KeywordMetric, LocalPackResult, RankObservation, SeoDevice, SeoNote, SeoService, SeoSpend, SeoTargets, SiteAudit,
  SearchConsoleData, SeoDataset, SitePerformance
} from '../domain/seo.ts';
import type { ListingsSnapshot } from '../domain/listings.ts';
import type { CompetitorWatchSnapshot } from '../domain/competitor-watch.ts';
import type { CrawledPath, CrawlerDay, EdgeCoverage, NotFoundPath, PageCount, ReferrerCount, VisitDay, Window, ZoneDay } from '../domain/traffic.ts';

import type { AnalyticsSnapshot } from '../domain/analytics.ts';
import type { RybbitSnapshot } from '../domain/rybbit.ts';
import type { BillingSnapshot } from '../domain/billing.ts';
import type { AeoTrackerSnapshot } from '../domain/aeo.ts';
import type { ClientAnalytics, ClientDetail, ClientLayer, ClientNote, ClientOverview, ClientQuery, ClientSegment, ClientsByZip, ClientSummary, MembershipInput, SegmentCriteria, WorkItem, Worklist } from '../domain/clients.ts';
import type { WillCountyHvacCoverage } from '../lib/will-county-hvac.ts';

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PropertyQuery {
  q?: string;                 // address or PIN substring
  zip?: string;
  city?: string;
  township?: string;
  county?: County;
  yearBuiltMin?: number;
  yearBuiltMax?: number;
  sqftMin?: number;
  sqftMax?: number;
  stories?: Stories;
  heatingType?: HeatingType;
  centralAir?: CentralAir;
  basement?: Basement;
  /** Only homes whose last HVAC permit is older than this date, or that have none. */
  noHvacPermitSince?: ISODate;
  source?: SourceId;
  sort?: 'address' | 'yearBuilt' | 'sqft' | 'lastRefreshedAt';
  dir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface PropertyRepository {
  search(query: PropertyQuery): Promise<Page<Property>>;
  get(id: string): Promise<PropertyDetail | null>;
  /** Distinct filter values present in the data (for dropdowns). */
  facets(): Promise<{ zips: string[]; cities: string[]; townships: string[] }>;
}

/** Aggregates are a repository concern, not a component one: in Supabase these are SQL views / RPCs over the
 *  full table, never a client-side reduce over 250k rows. */
export interface TerritoryFilter {
  /** Coverage-area id of a township, or undefined for everything. */
  territory?: string;
  source?: SourceId;
}

export interface HousingProfile {
  territory: string; // area id or 'all'
  label: string;
  homes: number;
  medianYearBuilt: number | null;
  medianSqft: number | null;
  /** Homes grouped by decade built, e.g. { 1950: 812 }. Unknown year excluded and counted separately. */
  byDecade: { decade: number; homes: number }[];
  yearBuiltUnknown: number;
  bySqftBand: { band: string; homes: number }[];
  byHeatingType: { type: HeatingType; homes: number }[];
  centralAir: { yes: number; no: number; unknown: number };
  withHvacPermit: number;
  asOf: string; // ISO timestamp of the newest record included
}

export interface MarketRepository {
  profile(filter: TerritoryFilter): Promise<HousingProfile>;
  /** One profile per township, for side-by-side comparison. */
  compareTerritories(filter: Pick<TerritoryFilter, 'source'>): Promise<HousingProfile[]>;
  /** Count of homes built before `builtBefore` with no HVAC permit since `noPermitSince`. Transparent inputs,
   *  not a score — see the Markets page copy. */
  countByAgeAndPermit(filter: TerritoryFilter & { builtBefore: number; noPermitSince: ISODate }): Promise<{ matching: number; of: number }>;
  /** Older homes in the live service-area snapshot, which has no permit dates. */
  countByAge?(filter: TerritoryFilter & { builtBefore: number }): Promise<{ matching: number; of: number }>;
  /** Number of property snapshots collected; trends need at least two. */
  snapshotCount(): Promise<number>;
}

export interface CoverageRepository {
  list(filter?: { kind?: CoverageArea['kind']; county?: County }): Promise<CoverageArea[]>;
  get(id: string): Promise<CoverageArea | null>;
}

export interface WeatherRepository {
  areas(): Promise<WeatherArea[]>;
  observations(areaId: string, from: ISODate, to: ISODate): Promise<WeatherObservation[]>;
  normals(areaId: string): Promise<WeatherNormal[]>;
  forecast(areaId: string): Promise<WeatherForecast | null>;
  alerts(areaId?: string): Promise<WeatherAlert[]>;
}

export interface DemandRepository {
  /** Daily demand, optionally for one township. Source: Sera (mocked in v1). */
  daily(from: ISODate, to: ISODate, areaId?: string): Promise<DemandMetric[]>;
}

export interface IngestionRepository {
  list(filter?: { status?: IngestionJob['status'] }): Promise<IngestionJob[]>;
  get(id: string): Promise<IngestionJob | null>;
}

export interface PropertySyncRepository {
  willCountyHvac(scope: { territory?: string; source?: string }): Promise<WillCountyHvacCoverage | null>;
  status(): Promise<{ refreshNeeded: boolean; snapshotRows: number; lastRefreshedAt: string | null }>;
  runs(): Promise<{ id: string; status: string; requestedBy: string | null; startedAt: string; finishedAt: string | null; rowsAfter: number | null }[]>;
  queue(requestedBy: string): Promise<{ id: string; alreadyQueued: boolean }>;
}

export interface QualityRepository {
  list(filter?: { kind?: IssueKind; severity?: DataQualityIssue['severity']; status?: DataQualityIssue['status'] }): Promise<DataQualityIssue[]>;
}

export interface ProjectRepository {
  list(): Promise<Project[]>;
}

export interface AuditRepository {
  recent(limit: number): Promise<AuditEvent[]>;
}

/** SEO and AEO data. A separate source from the rest of the Hub (SEO_DATA_SOURCE), because it comes from DataForSEO
 *  and a crawl, not from county records. The dataset is small (hundreds of rows per weekly refresh), so the
 *  roll-ups are pure functions in src/lib/seo/stats.ts rather than SQL. Rows come back sorted by date. */
export interface SeoRepository {
  /** 'mock' (synthetic) or 'snapshot' (the last `seo:refresh` run). Shown on every SEO page. */
  kind: 'mock' | 'snapshot';
  /** Last successful collection across the report or for the requested dataset. */
  takenAt(dataset?: SeoDataset): Promise<string | null>;
  targets(): Promise<SeoTargets>;
  rankings(filter?: { marketId?: string; service?: SeoService; device?: SeoDevice }): Promise<RankObservation[]>;
  /** Dated notes for the trend charts. */
  notes(): Promise<SeoNote[]>;
  local(filter?: { marketId?: string }): Promise<LocalPackResult[]>;
  /** Map-pack grid results, every refresh that has them. Empty until a refresh runs the grid step. */
  grid(filter?: { keyword?: string }): Promise<GridResult[]>;
  aiAnswers(filter?: { engine?: AiEngine; promptId?: string }): Promise<AiAnswer[]>;
  keywords(): Promise<KeywordMetric[]>;
  competitors(): Promise<CompetitorProfile[]>;
  audit(): Promise<SiteAudit | null>;
  /** Null until a refresh has pulled Search Console data. */
  searchConsole(): Promise<SearchConsoleData | null>;
  performance(): Promise<SitePerformance | null>;
  spend(): Promise<SeoSpend[]>;
}

/** Website traffic as Cloudflare sees it. Its own source switch (TRAFFIC_DATA_SOURCE), like SEO: the data comes from
 *  Cloudflare's analytics API via `npm run traffic:refresh`, never from the request path. Daily series come back
 *  sorted by date and limited to the window asked for; the top-N lists are whatever window the last refresh covered. */
export interface TrafficRepository {
  /** 'mock' (synthetic) or 'snapshot' (the last `traffic:refresh` run). */
  kind: 'mock' | 'snapshot';
  takenAt(): Promise<string | null>;
  zone(): Promise<string>;
  /** Whether the site's hostnames are proxied by the zone; null when unknown. */
  edge(): Promise<EdgeCoverage | null>;
  days(from: ISODate, to: ISODate): Promise<ZoneDay[]>;
  /** Null when Web Analytics isn't set up for the site. */
  visits(from: ISODate, to: ISODate): Promise<VisitDay[] | null>;
  crawlers(from: ISODate, to: ISODate): Promise<CrawlerDay[]>;
  pages(): Promise<{ window: Window; rows: PageCount[] } | null>;
  referrers(): Promise<{ window: Window; rows: ReferrerCount[] } | null>;
  crawledPaths(): Promise<{ window: Window; rows: CrawledPath[] } | null>;
  notFound(): Promise<{ window: Window; rows: NotFoundPath[] } | null>;
}

/** ARR clients mirrored from Sera (read-only; Sera stays the system of record). */
export interface ClientRepository {
  overview(): Promise<ClientOverview>;
  search(query: ClientQuery): Promise<Page<ClientSummary>>;
  /** Null when no Sera event mentions this customer. */
  get(id: string): Promise<ClientDetail | null>;
  analytics(): Promise<ClientAnalytics>;
  /** Null-free but empty until a Sera contact export is loaded. */
  byZip(): Promise<ClientsByZip>;
  worklist(kind: Worklist): Promise<WorkItem[]>;
  /** Every Sera membership with the member's last visit, and the membership events (for /clients/members). */
  memberships(): Promise<MembershipInput>;

  /* The Hub layer. Hub-owned and stored apart from the Sera mirror; nothing here is ever sent to Sera. */
  layer(id: string): Promise<ClientLayer>;
  addNote(id: string, body: string, author: LayerAuthor): Promise<ClientNote>;
  setTag(id: string, tag: string, on: boolean, author: LayerAuthor): Promise<void>;
  tagCounts(): Promise<{ tag: string; clients: number }[]>;
  segments(): Promise<ClientSegment[]>;
  /** Rejects with DuplicateSegment when the name is taken (case-insensitive). */
  saveSegment(name: string, criteria: SegmentCriteria, author: LayerAuthor): Promise<ClientSegment>;
  deleteSegment(id: string, author: LayerAuthor): Promise<boolean>;
}

/** Reviews and listings health. Its own source switch (LISTINGS_DATA_SOURCE): the data comes from
 *  `npm run listings:refresh`, never from the request path. */
export interface ListingsRepository {
  /** 'mock' (synthetic) or 'snapshot' (the last `listings:refresh` run). */
  kind: 'mock' | 'snapshot';
  snapshot(): Promise<ListingsSnapshot | null>;
}

export interface LayerAuthor { id: string; name: string }

/** Subscription and renewal watch: QuickBooks postings and the vendor register, read from one snapshot. */
export interface BillingRepository {
  kind: 'mock' | 'snapshot';
  snapshot(): Promise<BillingSnapshot | null>;
}

export interface Repositories {
  /** 'mock' or 'supabase' — shown in the UI so nobody mistakes demo numbers for real ones. */
  kind: 'mock' | 'supabase';
  seo: SeoRepository;
  traffic: TrafficRepository;
  analytics: () => Promise<AnalyticsSnapshot | null>;
  rybbit: () => Promise<RybbitSnapshot | null>;
  aeoTracker: () => Promise<AeoTrackerSnapshot | null>;
  listings: ListingsRepository;
  /** Monthly competitor watch (`npm run competitors:watch`); follows SEO_DATA_SOURCE. */
  competitorWatch(): Promise<CompetitorWatchSnapshot | null>;
  billing: BillingRepository;
  properties: PropertyRepository;
  markets: MarketRepository;
  coverage: CoverageRepository;
  weather: WeatherRepository;
  demand: DemandRepository;
  ingestion: IngestionRepository;
  propertySync?: PropertySyncRepository;
  quality: QualityRepository;
  projects: ProjectRepository;
  audit: AuditRepository;
  clients: ClientRepository;
}
