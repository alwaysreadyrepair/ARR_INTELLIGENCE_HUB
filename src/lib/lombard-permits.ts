import { createPermitSnapshotReader, type ReadPermits } from './permit-snapshot.ts';

export const LOMBARD_PERMIT_SOURCE = 'Village of Lombard permit archive';
export const LOMBARD_PERMIT_CATALOG = 'https://www.arcgis.com/home/item.html?id=38f74646cf0f48dea1220c9fc769f798';

export function createLombardPermitReader(env: Record<string, string | undefined>): ReadPermits {
  return createPermitSnapshotReader(env, {
    path: 'lombard', source: 'lombard-permits', label: LOMBARD_PERMIT_SOURCE,
    pin: /^\d{10}$/, requirePublishedParcel: true
  });
}
