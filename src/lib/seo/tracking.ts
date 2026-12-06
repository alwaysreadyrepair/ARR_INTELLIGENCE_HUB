/* Position-tracking roll-ups: visibility, estimated traffic, period comparison, competitors from the results pages,
 * landing pages, cannibalization, tags, SERP features and the "what changed" summary. Pure functions over
 * repository rows, shared by the pages and their CSV exports, so a CSV always matches the table it came from.
 *
 * A "search" (or check) is one keyword × city × device on one date: one RankObservation. Visibility and traffic
 * are estimates from a click-through curve, labelled as such wherever they're shown. */

import type { KeywordMetric, RankObservation, SeoDevice, SeoService, SeoTargets, SerpResult } from '../../domain/seo.ts';

const DAY = 86_400_000;

export const deviceOf = (r: RankObservation): SeoDevice => r.device ?? 'desktop';
export const checkKey = (r: RankObservation) => `${r.keyword}|${r.marketId}|${deviceOf(r)}`;
export const DEVICE_LABEL: Record<SeoDevice, string> = { desktop: 'Desktop', mobile: 'Mobile' };

// ─── Click-through curve ───

/** Share of a search's visibility by position, #1 = 100%: Semrush Position Tracking's own curve, read off ARR's
 *  project rows on 2026-12-03 (a keyword's visibility ÷ what #1 earns). Positions between the observed ones are
 *  interpolated. shortcut: past 70 the last observed slope is extended to 100; re-read if ARR ranks there. */
const CURVE: [number, number][] = [
  [1, 1], [2, 0.3434], [3, 0.261], [4, 0.217], [5, 0.1676], [6, 0.1126], [7, 0.1044], [8, 0.0962], [9, 0.0824], [10, 0.0604],
  [11, 0.0549], [12, 0.0412], [13, 0.0385], [14, 0.0357], [15, 0.0343], [16, 0.033], [17, 0.0319], [18, 0.031], [19, 0.0302], [20, 0.0288],
  [21, 0.0275], [22, 0.0269], [23, 0.0264], [24, 0.0258], [25, 0.0253], [26, 0.0247], [27, 0.0242], [28, 0.0236], [29, 0.0231],
  [31, 0.022], [32, 0.0214], [33, 0.0209], [36, 0.0192], [39, 0.0176], [41, 0.0165], [47, 0.0148], [49, 0.0143], [50, 0.014],
  [51, 0.0137], [52, 0.0135], [58, 0.0118], [70, 0.0085], [100, 0.0085 - 30 * ((0.0118 - 0.0085) / 12)]
];
export function ctr(position: number | null | undefined): number {
  if (position == null || position < 1 || position > 100) return 0;
  const i = CURVE.findIndex(([p]) => p >= position);
  const [p1, v1] = CURVE[i]!;
  if (p1 === position || i === 0) return v1;
  const [p0, v0] = CURVE[i - 1]!;
  return v0 + ((v1 - v0) * (position - p0)) / (p1 - p0);
}

/** Share of searchers who click the #1 result, as Semrush's estimated traffic implies (its daily traffic is
 *  volume ÷ 30 × 0.364 × the curve above). Estimated visits = monthly volume × this × ctr(position). */
export const CLICKS_AT_1 = 0.364;
export const visits = (position: number | null | undefined, volume: number) => volume * CLICKS_AT_1 * ctr(position);

/** Average position counts a search ARR doesn't rank in as position 100, the way Semrush does, so dropping out
 *  of the results pulls the average down instead of vanishing from it. */
export const NOT_RANKED_AS = 100;

// ─── Volume per search ───

/** Monthly searches attributed to one check of each keyword: the Chicago-market volume split evenly over the
 *  cities and devices the keyword is checked in, so summing checks doesn't count a keyword's volume seven times. */
export function checkVolumes(metrics: KeywordMetric[], t: SeoTargets): Map<string, number> {
  const devices = Math.max(1, t.devices?.length ?? 1);
  const out = new Map<string, number>();
  for (const k of t.keywords) {
    const m = metrics.find((x) => x.keyword.toLowerCase() === k.keyword.toLowerCase());
    const markets = Math.max(1, k.markets?.length ?? t.markets.length);
    out.set(k.keyword, (m?.searchVolume ?? 0) / (markets * devices));
  }
  return out;
}

// ─── Metrics over a set of checks ───

export interface TrackMetrics {
  checks: number;
  /** 0–1: average click share across the checks. */
  visibility: number;
  /** Estimated monthly visits from these checks. */
  traffic: number;
  avgPosition: number | null;
  top3: number;
  top10: number;
  top20: number;
  ranked: number;
}

export function metrics(rows: RankObservation[], vol: Map<string, number>): TrackMetrics {
  const n = rows.length;
  let vis = 0, traffic = 0, posSum = 0;
  for (const r of rows) {
    const c = ctr(r.position);
    vis += c;
    traffic += visits(r.position, vol.get(r.keyword) ?? 0);
    posSum += r.position ?? NOT_RANKED_AS;
  }
  const within = (max: number) => rows.filter((r) => r.position != null && r.position <= max).length;
  return { checks: n, visibility: n ? vis / n : 0, traffic, avgPosition: n ? posSum / n : null, top3: within(3), top10: within(10), top20: within(20), ranked: within(Infinity) };
}

export function datesOf(rows: { date: string }[]): string[] {
  return [...new Set(rows.map((r) => r.date))].sort();
}

export function metricsTrend(rows: RankObservation[], vol: Map<string, number>): (TrackMetrics & { date: string })[] {
  const byDate = groupBy(rows, (r) => r.date);
  return datesOf(rows).map((date) => ({ date, ...metrics(byDate.get(date) ?? [], vol) }));
}

// ─── Filters and period ───

export interface TrackingFilter {
  from: string | null;
  to: string | null;
  marketId?: string;
  device?: SeoDevice;
  service?: SeoService;
  tag?: string;
}

/** The comparison window: the latest refresh on or before `to`, against `from` (default: the refresh before it).
 *  Dates snap to refreshes that exist. With one refresh, from = to and every change is zero. */
export function period(allDates: string[], from?: string | null, to?: string | null): { from: string; to: string } | null {
  if (!allDates.length) return null;
  const end = (to && [...allDates].reverse().find((d) => d <= to)) || allDates.at(-1)!;
  const before = allDates.filter((d) => d < end);
  const start = (from && allDates.find((d) => d >= from && d < end)) || before.at(-1) || end;
  return { from: start, to: end };
}

const DEVICES: readonly SeoDevice[] = ['desktop', 'mobile'];

/** Read the shared tracking filters from the query string, keeping only values the targets know. */
export function readTrackingFilter(url: URL, t: SeoTargets | null): TrackingFilter {
  const p = url.searchParams;
  const iso = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const marketId = t?.markets.some((m) => m.id === p.get('market')) ? p.get('market')! : undefined;
  const device = (DEVICES as readonly string[]).includes(p.get('device') ?? '') ? (p.get('device') as SeoDevice) : undefined;
  const service = t?.keywords.some((k) => k.service === p.get('service')) ? (p.get('service') as SeoService) : undefined;
  const tag = p.get('tag') && allTags(t).includes(p.get('tag')!) ? p.get('tag')! : undefined;
  return { from: iso(p.get('from')), to: iso(p.get('to')), marketId, device, service, tag };
}

export function allTags(t: SeoTargets | null): string[] {
  return [...new Set((t?.keywords ?? []).flatMap((k) => k.tags ?? []))].sort();
}

/** Rows matching the market / device / service / tag parts of a filter (dates are handled by `period`). */
export function scope(rows: RankObservation[], f: Partial<TrackingFilter>, t: SeoTargets | null): RankObservation[] {
  const kw = new Map((t?.keywords ?? []).map((k) => [k.keyword, k]));
  return rows.filter((r) => {
    if (f.marketId && r.marketId !== f.marketId) return false;
    if (f.device && deviceOf(r) !== f.device) return false;
    const k = kw.get(r.keyword);
    if (f.service && k?.service !== f.service) return false;
    if (f.tag && !k?.tags?.includes(f.tag)) return false;
    return true;
  });
}

// ─── Change between two refreshes ───

export interface CheckChange {
  key: string;
  keyword: string;
  marketId: string;
  device: SeoDevice;
  before: RankObservation | undefined;
  after: RankObservation | undefined;
  from: number | null;
  to: number | null;
  /** Positions moved up the page (positive is better); null unless ranked both times. */
  delta: number | null;
  status: 'new' | 'lost' | 'improved' | 'declined' | 'same' | 'unranked';
  /** Change in this search's contribution to overall visibility (0–1 scale). */
  visDelta: number;
  traffic: number;
  trafficDelta: number;
  /** Extra visits a month if this search reached #1. */
  potential: number;
  volume: number;
}

export function compare(rows: RankObservation[], p: { from: string; to: string }, vol: Map<string, number>): CheckChange[] {
  const a = new Map(rows.filter((r) => r.date === p.from).map((r) => [checkKey(r), r]));
  const b = new Map(rows.filter((r) => r.date === p.to).map((r) => [checkKey(r), r]));
  const n = Math.max(1, b.size || a.size);
  const keys = [...new Set([...b.keys(), ...(p.from === p.to ? [] : a.keys())])];
  return keys.map((key) => {
    const before = p.from === p.to ? b.get(key) : a.get(key);
    const after = b.get(key);
    const any = (after ?? before)!;
    const from = before?.position ?? null, to = after?.position ?? null;
    const v = vol.get(any.keyword) ?? 0;
    const status: CheckChange['status'] =
      to != null && from == null ? 'new' : to == null && from != null ? 'lost' : to == null ? 'unranked' : to < from! ? 'improved' : to > from! ? 'declined' : 'same';
    return {
      key, keyword: any.keyword, marketId: any.marketId, device: deviceOf(any), before, after, from, to,
      delta: from != null && to != null ? from - to : null, status,
      visDelta: (ctr(to) - ctr(from)) / n,
      traffic: visits(to, v), trafficDelta: visits(to, v) - visits(from, v),
      potential: visits(1, v) - visits(to, v), volume: v
    };
  });
}

/** Searches entering and leaving the top N between the two refreshes. */
export function topNMoves(changes: CheckChange[], n: number): { now: number; gained: number; lost: number } {
  const inTop = (p: number | null) => p != null && p <= n;
  return {
    now: changes.filter((c) => inTop(c.to)).length,
    gained: changes.filter((c) => inTop(c.to) && !inTop(c.from)).length,
    lost: changes.filter((c) => !inTop(c.to) && inTop(c.from)).length
  };
}

export const improved = (c: CheckChange) => c.status === 'improved' || c.status === 'new';
export const declined = (c: CheckChange) => c.status === 'declined' || c.status === 'lost';

// ─── Domains on the results pages ───

/** Every domain's best position on a results page. Rows from before full results were kept fall back to ARR and
 *  the one competitor recorded above it. */
export function resultsOf(r: RankObservation, ownDomain: string): SerpResult[] {
  if (r.results) return r.results;
  const out: SerpResult[] = [];
  if (r.topCompetitor) out.push(r.topCompetitor);
  if (r.position != null) out.push({ domain: ownDomain, position: r.position });
  return out.sort((x, y) => x.position - y.position);
}

export function positionOf(r: RankObservation, domain: string, ownDomain: string): number | null {
  if (domain === ownDomain) return r.position;
  return resultsOf(r, ownDomain).find((x) => x.domain === domain)?.position ?? null;
}

export interface DomainStat {
  domain: string;
  own: boolean;
  visibility: number;
  prevVisibility: number;
  traffic: number;
  prevTraffic: number;
  /** Searches the domain appears in, within `depth`. */
  searches: number;
  avgPosition: number;
  /** Standard deviation of position (not-ranked counted as 100): how uneven the domain's rankings are. */
  spread: number;
  top3: number;
  top10: number;
  top20: number;
}

/** Visibility and rank distribution for every domain on the tracked results pages, within `depth` positions. */
export function domainStats(rows: RankObservation[], p: { from: string; to: string }, vol: Map<string, number>, ownDomain: string, depth = 20): DomainStat[] {
  const day = (d: string) => rows.filter((r) => r.date === d);
  const tally = (list: RankObservation[]) => {
    const out = new Map<string, { vis: number; traffic: number; positions: number[] }>();
    for (const r of list) {
      for (const x of resultsOf(r, ownDomain)) {
        if (x.position > depth) continue;
        const s = out.get(x.domain) ?? { vis: 0, traffic: 0, positions: [] };
        s.vis += ctr(x.position);
        s.traffic += visits(x.position, vol.get(r.keyword) ?? 0);
        s.positions.push(x.position);
        out.set(x.domain, s);
      }
    }
    return { out, n: Math.max(1, list.length) };
  };
  const now = tally(day(p.to));
  const before = tally(day(p.from));
  return [...now.out].map(([domain, s]) => {
    const all = [...s.positions, ...Array(Math.max(0, now.n - s.positions.length)).fill(NOT_RANKED_AS)] as number[];
    const mean = all.reduce((a, b) => a + b, 0) / all.length;
    const sd = Math.sqrt(all.reduce((a, b) => a + (b - mean) ** 2, 0) / all.length);
    const prev = before.out.get(domain);
    return {
      domain, own: domain === ownDomain,
      visibility: s.vis / now.n, prevVisibility: prev ? prev.vis / before.n : 0,
      traffic: s.traffic, prevTraffic: prev?.traffic ?? 0,
      searches: s.positions.length, avgPosition: mean, spread: sd,
      top3: s.positions.filter((x) => x <= 3).length, top10: s.positions.filter((x) => x <= 10).length, top20: s.positions.filter((x) => x <= 20).length
    };
  }).sort((a, b) => b.visibility - a.visibility || a.domain.localeCompare(b.domain));
}

/** Directory or marketplace (Yelp, Angi…), from the targets' list. Shown, but not counted as a contractor. */
export const isDirectory = (domain: string, list: string[] = []) => list.some((d) => domain === d || domain.endsWith(`.${d}`));

// ─── Landing pages ───

/** Same page with or without tracking parameters (utm_*, gclid…) is still one page. */
export function cleanUrl(u: string): string {
  try {
    const x = new URL(u);
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|gclid|fbclid|msclkid)/i.test(k)) x.searchParams.delete(k);
    x.hash = '';
    return x.toString();
  } catch {
    return u;
  }
}
export const hasTracking = (u: string) => /[?&](utm_|gclid|fbclid|msclkid)/i.test(u);

export interface PageStat {
  url: string;
  searches: number;
  prevSearches: number;
  traffic: number;
  prevTraffic: number;
  avgPosition: number | null;
  prevAvgPosition: number | null;
  volume: number;
  prevVolume: number;
  status: 'new' | 'lost' | 'kept';
  /** Google is ranking a URL with tracking parameters on it (usually a Google Business Profile link). */
  tracking: boolean;
}

/** Every ARR page ranking for one search with its position, as Semrush's Pages report counts them: the page that
 *  ranks best carries the search's position (map pack and AI Overview included), the others their organic one. */
function pagesOf(r: RankObservation): { url: string; position: number }[] {
  if (r.position == null) return [];
  const out = ourUrls(r).map((u) => (u.url === r.url ? { url: u.url, position: r.position! } : u));
  if (r.url && !out.some((u) => u.url === r.url)) out.unshift({ url: r.url, position: r.position });
  return out;
}

/** One row per ranking ARR URL (as Google shows it): how many tracked searches it ranks for, and their traffic. */
export function pageStats(rows: RankObservation[], p: { from: string; to: string }, vol: Map<string, number>): PageStat[] {
  const tally = (d: string) => {
    const out = new Map<string, { searches: number; traffic: number; pos: number; volume: number }>();
    for (const r of rows) {
      if (r.date !== d) continue;
      for (const u of pagesOf(r)) {
        const s = out.get(u.url) ?? { searches: 0, traffic: 0, pos: 0, volume: 0 };
        s.searches++;
        s.traffic += visits(u.position, vol.get(r.keyword) ?? 0);
        s.pos += u.position;
        s.volume += vol.get(r.keyword) ?? 0;
        out.set(u.url, s);
      }
    }
    return out;
  };
  const now = tally(p.to), before = p.from === p.to ? now : tally(p.from);
  return [...new Set([...now.keys(), ...before.keys()])].map((url) => {
    const a = now.get(url), b = before.get(url);
    return {
      url, searches: a?.searches ?? 0, prevSearches: b?.searches ?? 0, traffic: a?.traffic ?? 0, prevTraffic: b?.traffic ?? 0,
      avgPosition: a ? a.pos / a.searches : null, prevAvgPosition: b ? b.pos / b.searches : null,
      volume: a?.volume ?? 0, prevVolume: b?.volume ?? 0,
      status: !b ? 'new' : !a ? 'lost' : 'kept', tracking: hasTracking(url)
    } satisfies PageStat;
  }).sort((x, y) => y.traffic - x.traffic || y.searches - x.searches || x.url.localeCompare(y.url));
}

// ─── Cannibalization ───

/** ARR pages ranking for one search, best first. Old rows only know the best one. */
export const ourUrls = (r: RankObservation) => r.urls ?? (r.url && r.position != null ? [{ url: r.url, position: r.position }] : []);

export interface Cannibalization {
  ranked: number;
  /** Searches where two or more ARR pages rank, so they split Google's attention. */
  affected: RankObservation[];
  /** 0–1: share of ranked searches with a single ARR page. */
  health: number;
  pages: { url: string; affected: number; avgPosition: number; traffic: number; volume: number }[];
}

export function cannibalization(rows: RankObservation[], vol: Map<string, number>): Cannibalization {
  const ranked = rows.filter((r) => ourUrls(r).length > 0);
  const affected = ranked.filter((r) => new Set(ourUrls(r).map((u) => u.url)).size > 1);
  const pages = new Map<string, { url: string; affected: number; pos: number; traffic: number; volume: number }>();
  for (const r of affected) {
    for (const u of ourUrls(r)) {
      const s = pages.get(u.url) ?? { url: u.url, affected: 0, pos: 0, traffic: 0, volume: 0 };
      s.affected++;
      s.pos += u.position;
      s.traffic += visits(u.position, vol.get(r.keyword) ?? 0);
      s.volume += vol.get(r.keyword) ?? 0;
      pages.set(u.url, s);
    }
  }
  return {
    ranked: ranked.length, affected,
    health: ranked.length ? 1 - affected.length / ranked.length : 1,
    pages: [...pages.values()].map((s) => ({ url: s.url, affected: s.affected, avgPosition: s.pos / s.affected, traffic: s.traffic, volume: s.volume })).sort((a, b) => b.affected - a.affected || a.avgPosition - b.avgPosition)
  };
}

export function cannibalTrend(rows: RankObservation[], vol: Map<string, number>): { date: string; health: number; affected: number; ranked: number }[] {
  const byDate = groupBy(rows, (r) => r.date);
  return datesOf(rows).map((date) => {
    const c = cannibalization(byDate.get(date) ?? [], vol);
    return { date, health: c.health, affected: c.affected.length, ranked: c.ranked };
  });
}

// ─── Tags ───

export interface TagStat {
  tag: string;
  keywords: number;
  now: TrackMetrics;
  before: TrackMetrics;
  /** Chicago-market monthly searches across the tag's keywords. */
  volume: number;
}

export function tagStats(rows: RankObservation[], p: { from: string; to: string }, t: SeoTargets, kwMetrics: KeywordMetric[], vol: Map<string, number>): TagStat[] {
  return allTags(t).map((tag) => {
    const kws = t.keywords.filter((k) => k.tags?.includes(tag)).map((k) => k.keyword);
    const set = new Set(kws);
    const mine = rows.filter((r) => set.has(r.keyword));
    return {
      tag, keywords: kws.length,
      now: metrics(mine.filter((r) => r.date === p.to), vol),
      before: metrics(mine.filter((r) => r.date === p.from), vol),
      volume: kwMetrics.filter((m) => set.has(m.keyword)).reduce((s, m) => s + (m.searchVolume ?? 0), 0)
    };
  }).sort((a, b) => b.now.visibility - a.now.visibility || a.tag.localeCompare(b.tag));
}

// ─── SERP features ───

export const FEATURE_LABEL: Record<string, string> = {
  local_pack: 'Map pack', ai_overview: 'AI Overview', people_also_ask: 'People also ask', featured_snippet: 'Featured snippet',
  images: 'Images', video: 'Videos', short_videos: 'Short videos', top_stories: 'Top stories', knowledge_graph: 'Knowledge panel',
  related_searches: 'Related searches', people_also_search: 'People also search', perspectives: 'Perspectives',
  discussions_and_forums: 'Discussions and forums', local_services: 'Local Services ads', twitter: 'X (Twitter)', reviews: 'Reviews',
  hotels_pack: 'Hotels', carousel: 'Carousel', map: 'Map', answer_box: 'Answer box', shopping: 'Shopping', popular_products: 'Popular products',
  google_reviews: 'Google reviews', third_party_reviews: 'Third-party reviews', find_results_on: 'Find results on', things_to_do: 'Things to do'
};
export const featureLabel = (f: string) => FEATURE_LABEL[f] ?? f.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Rows that show ARR inside a feature. Old rows only knew about the map pack. */
export const ownedOf = (r: RankObservation) => r.owned ?? (r.inLocalPack ? ['local_pack'] : []);

export function featureStats(rows: RankObservation[]): { feature: string; shown: number; owned: number }[] {
  const out = new Map<string, { feature: string; shown: number; owned: number }>();
  for (const r of rows) {
    const own = new Set(ownedOf(r));
    for (const f of new Set(r.features)) {
      const s = out.get(f) ?? { feature: f, shown: 0, owned: 0 };
      s.shown++;
      if (own.has(f)) s.owned++;
      out.set(f, s);
    }
  }
  return [...out.values()].sort((a, b) => b.shown - a.shown || a.feature.localeCompare(b.feature));
}

// ─── Devices & locations ───

export interface TargetStat {
  marketId: string;
  device: SeoDevice;
  now: TrackMetrics;
  before: TrackMetrics;
}

export function targetStats(rows: RankObservation[], p: { from: string; to: string }, vol: Map<string, number>): TargetStat[] {
  const groups = groupBy(rows, (r) => `${r.marketId}|${deviceOf(r)}`);
  return [...groups].map(([key, list]) => {
    const [marketId, device] = key.split('|') as [string, SeoDevice];
    return { marketId, device, now: metrics(list.filter((r) => r.date === p.to), vol), before: metrics(list.filter((r) => r.date === p.from), vol) };
  }).sort((a, b) => b.now.visibility - a.now.visibility);
}

// ─── Summary ───

const pts = (v: number) => `${(Math.abs(v) * 100).toFixed(1)} points`;
const pctTxt = (v: number) => `${(v * 100).toFixed(1)}%`;

export interface SummaryInput {
  rows: RankObservation[];
  p: { from: string; to: string };
  vol: Map<string, number>;
  t: SeoTargets;
  kwMetrics: KeywordMetric[];
  /** Turns ids and dates into readable text. */
  label: { market: (id: string) => string; date: (d: string) => string; keyword: (k: string) => string };
}

/** Plain sentences about what changed between the two refreshes, most important first. Every number in them can
 *  be found again in one of the reports. */
export function summarize({ rows, p, vol, t, kwMetrics, label }: SummaryInput): string[] {
  if (p.from === p.to) return [`Only one refresh (${label.date(p.to)}) so far. Changes show from the second refresh on.`];
  const out: string[] = [];
  const at = (d: string) => rows.filter((r) => r.date === d);
  const a = metrics(at(p.from), vol), b = metrics(at(p.to), vol);
  const dv = b.visibility - a.visibility;
  out.push(`Visibility ${dv === 0 ? 'held at' : dv > 0 ? 'rose to' : 'fell to'} ${pctTxt(b.visibility)} between ${label.date(p.from)} and ${label.date(p.to)}${dv === 0 ? '' : ` (${dv > 0 ? '+' : '−'}${pts(dv)})`}.`);
  const ch = compare(rows, p, vol);
  out.push(`Positions improved in ${ch.filter(improved).length} searches and declined in ${ch.filter(declined).length}.`);
  const t3 = topNMoves(ch, 3), t10 = topNMoves(ch, 10);
  out.push(`${t3.gained} new in the top 3 (${t3.lost} lost) and ${t10.gained} new in the top 10 (${t10.lost} lost).`);
  const where = (c: CheckChange) => `${label.keyword(c.keyword)} in ${label.market(c.marketId)}${t.devices && t.devices.length > 1 ? ` (${c.device})` : ''}`;
  const pos = (n: number | null) => (n == null ? 'not ranked' : `#${n}`);
  const gains = ch.filter((c) => c.visDelta > 0).sort((x, y) => y.visDelta - x.visDelta).slice(0, 2);
  if (gains.length) out.push(`Biggest gains: ${gains.map((c) => `${where(c)} (${pos(c.from)} → ${pos(c.to)})`).join('; ')}.`);
  const drops = ch.filter((c) => c.visDelta < 0).sort((x, y) => x.visDelta - y.visDelta).slice(0, 2);
  if (drops.length) out.push(`Biggest drops: ${drops.map((c) => `${where(c)} (${pos(c.from)} → ${pos(c.to)})`).join('; ')}.`);
  const tags = tagStats(rows, p, t, kwMetrics, vol).map((x) => ({ tag: x.tag, d: x.now.visibility - x.before.visibility })).filter((x) => Math.abs(x.d) >= 0.005).sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
  if (tags[0]) out.push(`Visibility for the "${tags[0].tag}" tag ${tags[0].d > 0 ? 'rose' : 'fell'} by ${pts(tags[0].d)}.`);
  const pages = pageStats(rows, p, vol).map((x) => ({ ...x, d: x.traffic - x.prevTraffic })).filter((x) => Math.abs(x.d) >= 0.5).sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
  if (pages[0]) out.push(`Estimated traffic to ${pages[0].url.replace(/^https?:\/\/(www\.)?/, '')} ${pages[0].d > 0 ? 'grew' : 'fell'} by ${Math.abs(Math.round(pages[0].d))} visits a month, to ${Math.round(pages[0].traffic)}.`);
  const domains = domainStats(rows, p, vol, t.domain).filter((d) => !d.own);
  const tracked = new Set(t.competitors.map((c) => c.domain));
  const rival = domains.filter((d) => tracked.has(d.domain)).sort((x, y) => Math.abs(y.visibility - y.prevVisibility) - Math.abs(x.visibility - x.prevVisibility))[0];
  if (rival && Math.abs(rival.visibility - rival.prevVisibility) >= 0.005) out.push(`Competitor ${rival.domain} ${rival.visibility > rival.prevVisibility ? 'gained' : 'lost'} ${pts(rival.visibility - rival.prevVisibility)} of visibility.`);
  const newcomer = domains.filter((d) => !tracked.has(d.domain) && d.visibility - d.prevVisibility >= 0.01).sort((x, y) => y.visibility - y.prevVisibility - (x.visibility - x.prevVisibility))[0];
  if (newcomer) out.push(`${newcomer.domain} isn't a tracked competitor, but its visibility grew ${pts(newcomer.visibility - newcomer.prevVisibility)} to ${pctTxt(newcomer.visibility)}${isDirectory(newcomer.domain, t.directories) ? ' (a directory)' : ''}.`);
  const places = targetStats(rows, p, vol).map((x) => ({ ...x, d: x.now.visibility - x.before.visibility })).filter((x) => x.before.checks && Math.abs(x.d) >= 0.01).sort((x, y) => x.d - y.d);
  const worst = places[0];
  if (worst && worst.d < 0) out.push(`Visibility in ${label.market(worst.marketId)}${t.devices && t.devices.length > 1 ? ` on ${worst.device}` : ''} fell ${pts(worst.d)}.`);
  return out;
}

// ─── History and export ───

/** Which refresh dates to keep: every one from the last `allDays`, then the latest of each week back to `weeks`
 *  weeks, so a daily rankings run doesn't push the half-year trend out of the snapshot. */
export function keepDates(dates: string[], today: string, allDays: number, weeks: number): string[] {
  const t = Date.parse(`${today}T12:00:00Z`);
  const age = (d: string) => Math.round((t - Date.parse(`${d}T12:00:00Z`)) / DAY);
  const monday = (d: string) => {
    const x = new Date(`${d}T12:00:00Z`);
    x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
    return x.toISOString().slice(0, 10);
  };
  const weekly = new Map<string, string>();
  for (const d of [...dates].sort()) if (age(d) >= allDays && age(d) < weeks * 7) weekly.set(monday(d), d);
  return [...new Set([...weekly.values(), ...dates.filter((d) => age(d) < allDays)])].sort();
}

/** RFC 4180 CSV. Text cells that a spreadsheet would run as a formula (=, +, -, @ first) get a leading quote:
 *  domains, URLs and titles here come from search results, which anyone can write. */
export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    if (v == null) return '';
    if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 10000) / 10000) : '';
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = out.get(k);
    if (list) list.push(r);
    else out.set(k, [r]);
  }
  return out;
}
