/* The traffic repository reads one TrafficSnapshot per request from the selected data source. */

import type { TrafficSnapshot } from '../domain/traffic.ts';
import { within } from '../lib/traffic/stats.ts';
import type { TrafficRepository } from './types.ts';

export function trafficRepositoryFrom(kind: TrafficRepository['kind'], get: () => Promise<TrafficSnapshot | null>): TrafficRepository {
  // One read per repository instance (one per request), however many panels ask.
  let pending: Promise<TrafficSnapshot | null> | null = null;
  const snap = () => (pending ??= get());
  const need = async () => {
    const s = await snap();
    if (!s) throw new Error('No traffic snapshot loaded yet. Run `npm run traffic:refresh` and publish the snapshot.');
    return s;
  };
  return {
    kind,
    async takenAt() {
      return (await snap())?.takenAt ?? null;
    },
    async zone() {
      return (await need()).zone;
    },
    async edge() {
      return (await need()).edge ?? null;
    },
    async days(from, to) {
      return within((await need()).days, from, to);
    },
    async visits(from, to) {
      const v = (await need()).visits;
      return v ? within(v, from, to) : null;
    },
    async crawlers(from, to) {
      return within((await need()).crawlers, from, to);
    },
    async pages() {
      return (await need()).pages;
    },
    async referrers() {
      return (await need()).referrers;
    },
    async crawledPaths() {
      return (await need()).crawledPaths;
    },
    async notFound() {
      return (await need()).notFound;
    }
  };
}
