/* The SEO repository reads one SeoSnapshot per request from the selected data source. */

import type { SeoSnapshot } from '../domain/seo.ts';
import { NOTES } from '../data/seo/notes.ts';
import { reportTakenAt } from '../lib/report-freshness.ts';
import type { SeoRepository } from './types.ts';

const byDate = <T extends { date: string }>(rows: T[]) => [...rows].sort((a, b) => a.date.localeCompare(b.date));

export function seoRepositoryFrom(kind: SeoRepository['kind'], get: () => Promise<SeoSnapshot | null>): SeoRepository {
  // One read per repository instance (one per request), however many panels ask.
  let pending: Promise<SeoSnapshot | null> | null = null;
  const snap = () => (pending ??= get());
  const need = async () => {
    const s = await snap();
    if (!s) throw new Error('No SEO snapshot loaded yet. Run `npm run seo:refresh` and publish the snapshot.');
    return s;
  };
  return {
    kind,
    async takenAt(dataset) {
      return reportTakenAt(await snap(), dataset);
    },
    async targets() {
      return (await need()).targets;
    },
    async rankings(f = {}) {
      const s = await need();
      const service = f.service ? new Set(s.targets.keywords.filter((k) => k.service === f.service).map((k) => k.keyword)) : null;
      return byDate(s.rankings.filter((r) => (!f.marketId || r.marketId === f.marketId) && (!f.device || (r.device ?? 'desktop') === f.device) && (!service || service.has(r.keyword))));
    },
    async notes() {
      // Notes are company facts in data, so they show without a refresh; the snapshot may carry its own (mock).
      const s = await snap();
      return [...(s?.notes ?? []), ...NOTES].sort((a, b) => a.date.localeCompare(b.date));
    },
    async local(f = {}) {
      return byDate((await need()).local.filter((r) => !f.marketId || r.marketId === f.marketId));
    },
    async grid(f = {}) {
      return byDate(((await need()).grid ?? []).filter((r) => !f.keyword || r.keyword === f.keyword));
    },
    async aiAnswers(f = {}) {
      return byDate((await need()).ai.filter((a) => (!f.engine || a.engine === f.engine) && (!f.promptId || a.promptId === f.promptId)));
    },
    async keywords() {
      return (await need()).keywords;
    },
    async competitors() {
      return (await need()).competitors;
    },
    async audit() {
      return (await need()).audit;
    },
    async searchConsole() {
      return (await need()).searchConsole ?? null;
    },
    async performance() {
      return (await need()).performance ?? null;
    },
    async spend() {
      return byDate((await need()).spend);
    }
  };
}
