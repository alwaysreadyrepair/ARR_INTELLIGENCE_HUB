// County Land Use's Residential HVAC classification, reconciled December 7, 2026.
// See the beta kickoff verification for the public source and parcel matching rules.
export const WILL_COUNTY_HVAC_VERIFIED_ON = '2026-12-07';
const reviewedPropertySnapshotAt = '2026-12-07T09:00:35.911955+00:00';

const zipCounts = [
  { zip: '60423', territory: 'will-frankfort', matchedHomes: 74, datedHvacPermits: 77, issuedSince: '2010-03-04', issuedThrough: '2026-11-23' },
  { zip: '60448', territory: 'will-frankfort', matchedHomes: 27, datedHvacPermits: 28, issuedSince: '2012-04-13', issuedThrough: '2026-01-06' },
  { zip: '60491', territory: 'will-homer', matchedHomes: 2, datedHvacPermits: 2, issuedSince: '2013-04-30', issuedThrough: '2025-08-08' }
];

export function willCountyHvacScope(
  { territory, source }: { territory?: string; source?: string }, propertySnapshotAt: string | null
) {
  if (propertySnapshotAt !== reviewedPropertySnapshotAt || (source && source !== 'will-assessor')) return null;
  const rows = !territory || territory === 'all' ? zipCounts : zipCounts.filter((row) => row.territory === territory);
  if (!rows.length) return null;
  return {
    zips: rows.map((row) => row.zip),
    matchedHomes: rows.reduce((sum, row) => sum + row.matchedHomes, 0),
    datedHvacPermits: rows.reduce((sum, row) => sum + row.datedHvacPermits, 0),
    issuedSince: rows.map((row) => row.issuedSince).sort()[0]!,
    issuedThrough: rows.map((row) => row.issuedThrough).sort().at(-1)!
  };
}
