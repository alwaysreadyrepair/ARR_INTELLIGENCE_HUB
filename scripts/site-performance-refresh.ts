import type { SitePerformance } from '../src/domain/seo.ts';
import { collectCrux, collectLighthouse, PERFORMANCE_ORIGIN } from '../src/lib/seo/performance.ts';
import { createSnapshotS3, decodeSnapshot, snapshotKey } from '../src/lib/snapshots.ts';

const key = snapshotKey('production', 'seo');
const empty: SitePerformance = {
  origin: PERFORMANCE_ORIGIN,
  lighthouse: [],
  lighthouseFetchedAt: null,
  crux: [],
  cruxFetchedAt: null,
};

async function publish(
  storage: ReturnType<typeof createSnapshotS3>,
  patch: Partial<SitePerformance>,
  timestamp: 'lighthouseFetchedAt' | 'cruxFetchedAt',
) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await storage.get(key);
    if (!current) throw new Error('The existing production SEO snapshot is missing.');
    const previous = decodeSnapshot('seo', current.raw);
    const previousTimestamp = previous.performance?.[timestamp];
    if (previousTimestamp && patch[timestamp] && previousTimestamp >= patch[timestamp]) return;
    const performance = { ...empty, ...previous.performance, ...patch };
    try {
      const saved = await storage.put(key, JSON.stringify({ ...previous, performance }), current.etag);
      console.log(JSON.stringify({
        event: 'site-performance-published',
        source: timestamp === 'lighthouseFetchedAt' ? 'PageSpeed Insights' : 'Chrome UX Report',
        versionId: saved.versionId,
        fetchedAt: patch[timestamp],
        lighthouseAudits: performance.lighthouse.length,
        cruxCoverage: performance.crux.filter((row) => row.metrics).map((row) => row.device),
      }));
      return;
    } catch (error) {
      const status = (error as { cause?: { $metadata?: { httpStatusCode?: number } } }).cause?.$metadata?.httpStatusCode;
      if (attempt === 2 || (status !== 409 && status !== 412)) throw error;
    }
  }
}

try {
  if (process.env.SNAPSHOT_ENVIRONMENT !== 'production') throw new Error('This collector requires the production environment.');
  const secret = process.env.GOOGLE_PERFORMANCE_API_KEY ?? '';
  const timestamp = new Date().toISOString();
  const storage = createSnapshotS3(process.env.SNAPSHOT_BUCKET);
  const sources = ['PageSpeed Insights', 'Chrome UX Report'];
  const results = await Promise.allSettled([
    collectLighthouse(secret).then((lighthouse) => publish(storage, { lighthouse, lighthouseFetchedAt: timestamp }, 'lighthouseFetchedAt')),
    collectCrux(secret).then((crux) => publish(storage, { crux, cruxFetchedAt: timestamp }, 'cruxFetchedAt')),
  ]);
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') return;
    console.error(JSON.stringify({ event: 'site-performance-failed', source: sources[i], message: result.reason?.message ?? 'Refresh failed.' }));
    process.exitCode = 1;
  });
} catch (error) {
  console.error(JSON.stringify({ event: 'site-performance-failed', message: error instanceof Error ? error.message : 'Refresh failed.' }));
  process.exitCode = 1;
}
