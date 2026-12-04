/* The traffic repository over one `TrafficSnapshot`, the same shape as the SEO one: mock mode builds a synthetic
 * snapshot (repositories/mock/traffic.ts), snapshot mode reads the one `npm run traffic:refresh` wrote and
 * `npm run snapshot -- push` put in the S3 snapshot bucket (in dev, `.traffic/snapshot.json`). */

import type { TrafficSnapshot } from '../domain/traffic.ts';
import { within } from '../lib/traffic/stats.ts';
import type { TrafficRepository } from './types.ts';

/** S3 key (and `.traffic/` file) the push writes and this repository reads. */
export const TRAFFIC_SNAPSHOT_KEY = 'traffic:snapshot';

export function trafficRepositoryFrom(kind: TrafficRepository['kind'], get: () => Promise<TrafficSnapshot | null>): TrafficRepository {
  // One read per repository instance (one per request), however many panels ask.
  let pending: Promise<TrafficSnapshot | null> | null = null;
  const snap = () => (pending ??= get());
  const need = async () => {
    const s = await snap();
    if (!s) throw new Error('No traffic snapshot loaded yet. Run `npm run traffic:refresh`, then `npm run snapshot -- push traffic <stage>` (in dev, the refresh alone is enough).');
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

/** The one store method this needs (src/lib/snapshots.ts). */
export interface TrafficKv {
  get(key: string, type: 'json'): Promise<unknown>;
}

/** Snapshot mode: read the JSON the refresh pushed to S3. A missing binding or key is an error the panels show. */
export function kvTrafficRepository(kv: TrafficKv | undefined): TrafficRepository {
  return trafficRepositoryFrom('snapshot', async () => {
    if (!kv) throw new Error('TRAFFIC_DATA_SOURCE=snapshot, but SNAPSHOT_BUCKET is not set (see sst.config.ts).');
    const snapshot = (await kv.get(TRAFFIC_SNAPSHOT_KEY, 'json')) as TrafficSnapshot | null;
    if (snapshot && snapshot.version !== 1) throw new Error(`Traffic snapshot version ${String(snapshot.version)} isn't supported by this build.`);
    return snapshot;
  });
}
