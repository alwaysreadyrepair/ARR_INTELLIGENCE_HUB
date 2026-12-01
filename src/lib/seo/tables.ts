/* The rankings and competitor tables, built once for the page and its CSV export from the same query string. */

import type { KeywordIntent, SeoDevice } from '../../domain/seo.ts';
import { enumParam, intParam } from '../filters.ts';
import type { TrackingData } from './page.ts';
import { compare, ctr, declined, domainStats, improved, isDirectory, ownedOf, resultsOf, type CheckChange, type DomainStat } from './tracking.ts';

// ─── Rankings ───

export const RANK_SORTS = ['keyword', 'position', 'change', 'visibility', 'traffic', 'potential', 'volume', 'cpc', 'difficulty'] as const;
export type RankSort = (typeof RANK_SORTS)[number];
export const RANK_STATUS = ['all', 'improved', 'declined', 'new', 'lost', 'top3', 'top10', 'unranked'] as const;
export type RankStatus = (typeof RANK_STATUS)[number];
export const PAGE_SIZE = 50;

export interface RankRow extends CheckChange {
  tags: string[];
  service: string | null;
  intent: KeywordIntent | null;
  difficulty: number | null;
  cpc: number | null;
  /** Keyword-level monthly searches: Chicago market, or the US when the volume toggle says so. */
  keywordVolume: number | null;
  /** This search's share of total visibility at the end of the period (0–1). */
  visibility: number;
  url: string | null;
  ahead: { domain: string; position: number } | null;
  features: string[];
  owned: string[];
}

export interface RankQuery {
  q: string;
  status: RankStatus;
  sort: RankSort;
  dir: 'asc' | 'desc';
  page: number;
  volume: 'local' | 'national';
}

export function readRankQuery(url: URL): RankQuery {
  const sort = enumParam(url, 'sort', RANK_SORTS) ?? 'position';
  return {
    q: (url.searchParams.get('q') ?? '').trim().slice(0, 80),
    status: enumParam(url, 'status', RANK_STATUS) ?? 'all',
    sort,
    dir: enumParam(url, 'dir', ['asc', 'desc'] as const) ?? (sort === 'keyword' || sort === 'position' ? 'asc' : 'desc'),
    page: intParam(url, 'page', 1, 10_000) ?? 1,
    volume: enumParam(url, 'volume', ['local', 'national'] as const) ?? 'local'
  };
}

export function rankTable(d: TrackingData, q: RankQuery): { rows: RankRow[]; total: number; pages: number } {
  if (!d.p || !d.t) return { rows: [], total: 0, pages: 0 };
  const own = d.t.domain;
  const kw = new Map(d.t.keywords.map((k) => [k.keyword, k]));
  const km = new Map(d.kwMetrics.map((m) => [m.keyword.toLowerCase(), m]));
  const n = Math.max(1, d.rows.filter((r) => r.date === d.p!.to).length);
  let rows: RankRow[] = compare(d.rows, d.p, d.vol).map((c) => {
    const m = km.get(c.keyword.toLowerCase());
    const r = c.after ?? c.before!;
    const pos = c.to;
    return {
      ...c,
      tags: kw.get(c.keyword)?.tags ?? [], service: kw.get(c.keyword)?.service ?? null,
      intent: m?.intent ?? null, difficulty: m?.difficulty ?? null, cpc: m?.cpc ?? null,
      keywordVolume: q.volume === 'national' ? (m?.nationalVolume ?? null) : (m?.searchVolume ?? null),
      visibility: ctr(pos) / n,
      url: c.after?.url ?? null,
      ahead: c.after ? resultsOf(c.after, own).find((x) => x.domain !== own && (pos == null || x.position < pos)) ?? null : null,
      features: r.features, owned: c.after ? ownedOf(c.after) : []
    };
  });
  const needle = q.q.toLowerCase();
  if (needle) rows = rows.filter((r) => r.keyword.toLowerCase().includes(needle) || (r.url ?? '').toLowerCase().includes(needle));
  const test: Record<RankStatus, (r: RankRow) => boolean> = {
    all: () => true, improved, declined, new: (r) => r.status === 'new', lost: (r) => r.status === 'lost',
    top3: (r) => r.to != null && r.to <= 3, top10: (r) => r.to != null && r.to <= 10, unranked: (r) => r.to == null
  };
  rows = rows.filter(test[q.status]);
  const key: Record<RankSort, (r: RankRow) => number | string> = {
    keyword: (r) => `${r.keyword}|${r.marketId}|${r.device}`,
    position: (r) => r.to ?? 1e6, change: (r) => r.delta ?? (r.status === 'new' ? 1e5 : r.status === 'lost' ? -1e5 : 0),
    visibility: (r) => r.visibility, traffic: (r) => r.traffic, potential: (r) => r.potential, volume: (r) => r.keywordVolume ?? -1,
    cpc: (r) => r.cpc ?? -1, difficulty: (r) => r.difficulty ?? -1
  };
  const k = key[q.sort], sign = q.dir === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    const x = k(a), y = k(b);
    const c = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number);
    return c * sign || a.keyword.localeCompare(b.keyword) || a.marketId.localeCompare(b.marketId) || a.device.localeCompare(b.device);
  });
  return { rows, total: rows.length, pages: Math.max(1, Math.ceil(rows.length / PAGE_SIZE)) };
}

export const INTENT_SHORT: Record<KeywordIntent, string> = { commercial: 'C', informational: 'I', navigational: 'N', transactional: 'T' };
export const deviceText = (d: SeoDevice) => (d === 'mobile' ? 'Mobile' : 'Desktop');

// ─── Competitors ───

export const DEPTHS = [3, 10, 20] as const;

export interface DomainQuery {
  depth: (typeof DEPTHS)[number];
  /** Show directories (Yelp, Angi…) in the list. */
  directories: boolean;
  page: number;
}

export function readDomainQuery(url: URL): DomainQuery {
  const depth = Number(url.searchParams.get('depth'));
  return {
    depth: (DEPTHS as readonly number[]).includes(depth) ? (depth as DomainQuery['depth']) : 20,
    directories: url.searchParams.get('directories') !== 'hide',
    page: intParam(url, 'page', 1, 10_000) ?? 1
  };
}

export type DomainRow = DomainStat & { tracked: boolean; directory: boolean };

export function domainTable(d: TrackingData, q: DomainQuery): DomainRow[] {
  if (!d.p || !d.t) return [];
  const tracked = new Set(d.t.competitors.map((c) => c.domain));
  return domainStats(d.rows, d.p, d.vol, d.t.domain, q.depth)
    .map((x) => ({ ...x, tracked: tracked.has(x.domain), directory: isDirectory(x.domain, d.t!.directories) }))
    .filter((x) => q.directories || !x.directory || x.own);
}
