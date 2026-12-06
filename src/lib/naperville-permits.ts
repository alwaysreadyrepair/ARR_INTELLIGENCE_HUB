import { createPermitSnapshotReader, type ReadPermits } from './permit-snapshot.ts';

export const NAPERVILLE_PERMIT_SOURCE = 'City of Naperville building permit records';
export const NAPERVILLE_PERMIT_CATALOG = 'https://services1.arcgis.com/rXJ6QApc2sOtl1Pd/arcgis/rest/services/Building_Permits_View/FeatureServer/0';

export function normalizeDuPagePin(raw: string): string | null {
  const digits = raw.replace(/[- ]/g, '');
  return /^\d{10}$/.test(digits) ? digits : null;
}

export function createNapervillePermitReader(
  env: Record<string, string | undefined>,
  read?: (key: string) => Promise<string | null>
): ReadPermits {
  return createPermitSnapshotReader(env, {
    path: 'naperville', source: 'naperville-permits', label: NAPERVILLE_PERMIT_SOURCE,
    pin: /^\d{10}$/, requirePublishedParcel: true
  }, read);
}
