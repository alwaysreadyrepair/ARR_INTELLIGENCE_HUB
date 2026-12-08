import { isCalendarDate } from './municipal-hvac-coverage.ts';
import { createSnapshotS3, snapshotEnvironment } from './snapshots.ts';

const territories = new Map([
  ['will-frankfort', ['60423', '60448']],
  ['will-homer', ['60491']]
]);
const reviewedZips = Array.from(territories.values()).flat();

interface WillCountyPermit {
  permit: string;
  pin: string;
  zip: string;
  issuedOn: string;
}

export interface WillCountyHvacCoverage {
  zips: string[];
  matchedHomes: number;
  datedHvacPermits: number;
  issuedSince: string | null;
  issuedThrough: string | null;
  reviewedOn: string;
}

type Scope = { territory?: string; source?: string };
type ReadParcels = (propertyKeys: string[], zips: string[]) => Promise<{ property_key: string; zip: string | null }[]>;
const parcelKey = (pin: string) => `il-will:${pin}`;

export async function willCountyHvacScope(
  { territory, source }: Scope, input: unknown, readParcels: ReadParcels
): Promise<WillCountyHvacCoverage | null> {
  const zips = territory && territory !== 'all' ? territories.get(territory) : reviewedZips;
  if (!zips || (source && source !== 'will-assessor') || !input || typeof input !== 'object') return null;

  const { version, reviewedOn, records } = input as { version?: number; reviewedOn?: string; records?: WillCountyPermit[] };
  if (version !== 1 || !isCalendarDate(reviewedOn) || !Array.isArray(records) || !records.length ||
      !records.every((row) => row && typeof row.permit === 'string' && row.permit.trim() &&
        typeof row.pin === 'string' && /^\d{16}$/.test(row.pin) && reviewedZips.includes(row.zip) &&
        isCalendarDate(row.issuedOn) && row.issuedOn <= reviewedOn) ||
      new Set(records.map((row) => row.permit)).size !== records.length) return null;

  const candidates = records.filter((row) => zips.includes(row.zip));
  if (!candidates.length) return null;
  const propertyKeys = Array.from(new Set(candidates.map((row) => parcelKey(row.pin))));
  const parcels = await readParcels(propertyKeys, zips);
  // The active view is keyed by jurisdiction and full PIN. Require the permit's ZIP as well.
  const activeZips = new Map(parcels.map((row) => [row.property_key, row.zip]));
  const matches = candidates.filter((row) => activeZips.get(parcelKey(row.pin)) === row.zip);
  const dates = matches.map((row) => row.issuedOn).sort();

  return {
    zips,
    matchedHomes: new Set(matches.map((row) => row.pin)).size,
    datedHvacPermits: matches.length,
    issuedSince: dates[0] ?? null,
    issuedThrough: dates.at(-1) ?? null,
    reviewedOn
  };
}

export async function readWillCountyHvac(
  env: Record<string, string | undefined>, scope: Scope, readParcels: ReadParcels
): Promise<WillCountyHvacCoverage | null> {
  if (!env.SNAPSHOT_BUCKET?.trim()) return null;
  try {
    const environment = snapshotEnvironment(env.SNAPSHOT_ENVIRONMENT ?? 'production');
    const key = `${environment}/permits/will-county/issued-residential-hvac.json`;
    const snapshot = await createSnapshotS3(env.SNAPSHOT_BUCKET).get(key);
    return snapshot ? await willCountyHvacScope(scope, JSON.parse(snapshot.raw), readParcels) : null;
  } catch (error) {
    console.warn('[hub] Will County HVAC coverage unavailable:', error instanceof Error ? error.message : 'unknown error');
    return null;
  }
}
