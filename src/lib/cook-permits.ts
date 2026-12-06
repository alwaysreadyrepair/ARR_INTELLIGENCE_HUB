import { createPermitSnapshotReader, type ReadPermits } from './permit-snapshot.ts';

export const COOK_PERMIT_SOURCE = 'Cook County Assessor permit records';
export const COOK_PERMIT_CATALOG = 'https://datacatalog.cookcountyil.gov/d/6yjf-dfxs';

export function normalizeCookPin(raw: string): string | null {
  const digits = raw.replace(/[- ]/g, '');
  return /^\d{10,14}$/.test(digits) ? digits.padStart(14, '0') : null;
}

export function createCookPermitReader(
  env: Record<string, string | undefined>,
  read?: (key: string) => Promise<string | null>
): ReadPermits {
  return createPermitSnapshotReader(env, {
    path: 'cook', source: 'cook-permits', label: COOK_PERMIT_SOURCE, pin: /^\d{14}$/
  }, read);
}
