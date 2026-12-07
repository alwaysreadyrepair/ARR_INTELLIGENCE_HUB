/* What every position-tracking page loads: targets, rankings, keyword metrics and notes, plus the filter and
 * comparison period read from the query string. One place, so each page and its CSV export agree. */

import type { KeywordMetric, RankObservation, SeoNote, SeoTargets } from '../../domain/seo.ts';
import type { SeoRepository } from '../../repositories/types.ts';
import { hasData, load, type Loaded, type Simulate } from '../load.ts';
import { shortDate } from './stats.ts';
import { checkVolumes, datesOf, period, readTrackingFilter, scope, type TrackingFilter } from './tracking.ts';

export interface TrackingData {
  takenAt: string | null;
  targets: Loaded<SeoTargets>;
  ranks: Loaded<RankObservation[]>;
  t: SeoTargets | null;
  f: TrackingFilter;
  /** Every rank row, unfiltered. */
  all: RankObservation[];
  /** Rows after the city / device / service / tag filter. */
  rows: RankObservation[];
  /** Refresh dates in the data, oldest first. */
  dates: string[];
  p: { from: string; to: string } | null;
  kwMetrics: KeywordMetric[];
  vol: Map<string, number>;
  notes: SeoNote[];
  marketName: (id: string) => string;
}

export async function loadTracking(seo: SeoRepository, url: URL, opts: { simulate: Simulate; now: Date }): Promise<TrackingData> {
  const takenAt = await seo.takenAt('rankings').catch(() => null);
  const asOf = () => takenAt;
  const [targets, ranks, kws, notes] = await Promise.all([
    load(() => seo.targets(), opts),
    load(() => seo.rankings(), { ...opts, asOf, staleKind: 'seo' }),
    load(() => seo.keywords(), opts),
    seo.notes().catch(() => [] as SeoNote[])
  ]);
  const t = hasData(targets) ? targets.data : null;
  const f = readTrackingFilter(url, t);
  const all = hasData(ranks) ? ranks.data : [];
  const dates = datesOf(all);
  const kwMetrics = hasData(kws) ? kws.data : [];
  return {
    takenAt, targets, ranks, t, f, all, dates, notes, kwMetrics,
    rows: scope(all, f, t),
    p: period(dates, f.from, f.to),
    vol: t ? checkVolumes(kwMetrics, t) : new Map(),
    marketName: (id) => t?.markets.find((m) => m.id === id)?.city ?? id
  };
}

/** Pin each note to the first refresh on or after its date, for a chart over `dates`. */
export function noteMarks(dates: string[], notes: SeoNote[]): { index: number; text: string }[] {
  return notes.flatMap((n) => {
    const i = dates.findIndex((d) => d >= n.date);
    return i < 0 ? [] : [{ index: i, text: `${shortDate(n.date)}: ${n.text}` }];
  });
}

/** "Nov 9 → Nov 16", for subtitles. */
export const periodText = (p: { from: string; to: string } | null) => (!p ? '' : p.from === p.to ? shortDate(p.to) : `${shortDate(p.from)} → ${shortDate(p.to)}`);

/** Visibility as a percentage with two decimals, the way it's quoted in the reports. */
export const visText = (v: number) => `${(v * 100).toFixed(2)}%`;

/** Query string for the CSV link: the page's own filters, at the export path. */
export const exportHref = (report: string, url: URL) => `/seo/export/${report}.csv${url.search}`;

export function rankTrackingSource(targets: SeoTargets | null): string {
  return targets?.trackingProvider === 'serpapi'
    ? 'SerpApi · Google organic results, desktop first page'
    : 'DataForSEO SERP · Google organic results';
}
