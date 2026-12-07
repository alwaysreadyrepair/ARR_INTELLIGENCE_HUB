import { createSnapshotS3, snapshotEnvironment } from './snapshots.ts';

interface CookHvacCount {
  homes: number;
  eligibleHomes: number;
  matchedHomes: number;
  datedHvacPermits: number;
}

interface CookHvacCoverage {
  version: 1;
  permitRelease: string;
  permitDataAsOf: string;
  propertySnapshotAt: string;
  total: CookHvacCount;
  byTerritory: Record<string, CookHvacCount>;
}

const wholeCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

function validCount(row: CookHvacCount | undefined): boolean {
  return !!row && [row.homes, row.eligibleHomes, row.matchedHomes, row.datedHvacPermits].every(wholeCount) &&
    row.matchedHomes <= row.eligibleHomes && row.eligibleHomes <= row.homes && row.datedHvacPermits >= row.matchedHomes;
}

export async function readCookHvacCoverage(
  env: Record<string, string | undefined>,
  propertySnapshotAt: () => Promise<string | null>,
  read = async (key: string) => (await createSnapshotS3(env.SNAPSHOT_BUCKET).get(key))?.raw ?? null
): Promise<CookHvacCoverage | null> {
  if (!env.SNAPSHOT_BUCKET?.trim()) return null;
  try {
    const root = `${snapshotEnvironment(env.SNAPSHOT_ENVIRONMENT ?? 'production')}/permits/cook`;
    const current = await read(`${root}/current.json`);
    if (!current) return null;
    const manifest = JSON.parse(current) as { version: number; release: string; dataAsOf: string } | null;
    if (manifest?.version !== 1 || !/^\d{8}T\d{12}Z$/.test(manifest.release) ||
        typeof manifest.dataAsOf !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(manifest.dataAsOf) ||
        !Number.isFinite(Date.parse(manifest.dataAsOf))) return null;
    const [raw, activeSnapshot] = await Promise.all([
      read(`${root}/releases/${manifest.release}/service-area-hvac.json`),
      propertySnapshotAt()
    ]);
    if (!raw) return null;
    const report = JSON.parse(raw) as CookHvacCoverage | null;
    if (report?.version !== 1 || report.permitRelease !== manifest.release || report.permitDataAsOf !== manifest.dataAsOf ||
        !validCount(report.total) || !report.byTerritory || typeof report.byTerritory !== 'object' ||
        Array.isArray(report.byTerritory) || !Object.values(report.byTerritory).every(validCount)) return null;
    return activeSnapshot === report.propertySnapshotAt && typeof activeSnapshot === 'string' &&
      Number.isFinite(Date.parse(activeSnapshot)) ? report : null;
  } catch (error) {
    console.warn('[hub] Cook HVAC coverage unavailable:', error instanceof Error ? error.message : 'unknown error');
    return null;
  }
}

export function cookHvacScope(
  report: CookHvacCoverage | null,
  { territory, source }: { territory?: string; source?: string } = {}
): CookHvacCount | null {
  if (!report || (source && source !== 'cook-assessor')) return null;
  const row = territory && territory !== 'all'
    ? (Object.hasOwn(report.byTerritory, territory) ? report.byTerritory[territory] : null)
    : report.total;
  return row?.eligibleHomes ? row : null;
}
