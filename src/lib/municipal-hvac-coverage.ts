import { createSnapshotS3, snapshotEnvironment } from './snapshots.ts';

export const MUNICIPAL_HVAC_FEEDS = {
  naperville: { label: 'Naperville building permit register', territory: 'dupage-naperville', zips: ['60540', '60563', '60564', '60565'],
    url: 'https://services1.arcgis.com/rXJ6QApc2sOtl1Pd/arcgis/rest/services/Building_Permits_View/FeatureServer/0' },
  lombard: { label: 'Lombard permit archive', territory: 'dupage-lombard', zips: ['60148'],
    url: 'https://www.arcgis.com/home/item.html?id=38f74646cf0f48dea1220c9fc769f798' }
} as const;

export type MunicipalHvacFeed = keyof typeof MUNICIPAL_HVAC_FEEDS;
type PermitScope = { territory?: string; source?: string };
export interface PermitCount {
  homes: number;
  eligibleHomes: number;
  matchedHomes: number;
  datedHvacPermits: number;
}

export interface MunicipalHvacCoverage {
  version: 1;
  permitRelease: string;
  permitDataAsOf: string;
  propertySnapshotAt: string;
  issuedSince: string;
  issuedThrough: string;
  total: PermitCount;
  byTerritory: Record<string, PermitCount>;
}

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validCount(count: PermitCount | undefined): boolean {
  return !!count && [count.homes, count.eligibleHomes, count.matchedHomes, count.datedHvacPermits]
    .every((n) => Number.isSafeInteger(n) && n >= 0) && count.matchedHomes <= count.eligibleHomes &&
    count.eligibleHomes <= count.homes && count.matchedHomes <= count.datedHvacPermits &&
    (count.matchedHomes > 0 || count.datedHvacPermits === 0);
}

export async function readMunicipalHvacCoverage(
  env: Record<string, string | undefined>, feed: MunicipalHvacFeed, propertySnapshotAt: string | null,
  read = async (key: string) => (await createSnapshotS3(env.SNAPSHOT_BUCKET).get(key))?.raw ?? null
): Promise<MunicipalHvacCoverage | null> {
  if (!env.SNAPSHOT_BUCKET?.trim() || !propertySnapshotAt || !Number.isFinite(Date.parse(propertySnapshotAt))) return null;
  try {
    const root = `${snapshotEnvironment(env.SNAPSHOT_ENVIRONMENT ?? 'production')}/permits/${feed}`;
    const raw = await read(`${root}/current.json`);
    if (!raw) return null;
    const manifest = JSON.parse(raw) as { version: number; release: string; dataAsOf: string; issuedSince: string; issuedThrough?: string } | null;
    if (manifest?.version !== 1 || !/^\d{8}T\d{12}Z$/.test(manifest.release) ||
        typeof manifest.dataAsOf !== 'string' || !isCalendarDate(manifest.dataAsOf.slice(0, 10)) ||
        !Number.isFinite(Date.parse(manifest.dataAsOf)) || !isCalendarDate(manifest.issuedSince)) return null;
    const summary = await read(`${root}/releases/${manifest.release}/service-area-hvac.json`);
    if (!summary) return null;
    const report = JSON.parse(summary) as MunicipalHvacCoverage | null;
    if (report?.version !== 1 || report.permitRelease !== manifest.release || report.permitDataAsOf !== manifest.dataAsOf ||
        report.propertySnapshotAt !== propertySnapshotAt || report.issuedSince !== manifest.issuedSince ||
        !isCalendarDate(report.issuedThrough) || report.issuedThrough < report.issuedSince ||
        report.issuedThrough > manifest.dataAsOf.slice(0, 10) ||
        (manifest.issuedThrough != null && report.issuedThrough !== manifest.issuedThrough) ||
        !validCount(report.total) || !report.byTerritory || typeof report.byTerritory !== 'object' ||
        Array.isArray(report.byTerritory) || !Object.values(report.byTerritory).every(validCount)) return null;
    return report;
  } catch (error) {
    console.warn(`[hub] ${feed} HVAC coverage unavailable:`, error instanceof Error ? error.message : 'unknown error');
    return null;
  }
}

export function municipalHvacScope(report: MunicipalHvacCoverage | null, { territory, source }: PermitScope) {
  if (!report || (source && source !== 'dupage-assessor')) return null;
  const count = territory && territory !== 'all'
    ? (Object.hasOwn(report.byTerritory, territory) ? report.byTerritory[territory] : null)
    : report.total;
  return count?.eligibleHomes ? count : null;
}

export function municipalHvacSelection({ territory, source }: PermitScope) {
  const selectedTerritory = territory && territory !== 'all' ? territory : undefined;
  const showDuPage = !source || source === 'dupage-assessor';
  const feeds = (Object.keys(MUNICIPAL_HVAC_FEEDS) as MunicipalHvacFeed[])
    .filter((feed) => showDuPage && (!selectedTerritory || MUNICIPAL_HVAC_FEEDS[feed].territory === selectedTerritory));
  const showWill = (!source || source === 'will-assessor') && (!selectedTerritory || selectedTerritory.startsWith('will-'));
  return { feeds, showWill };
}
