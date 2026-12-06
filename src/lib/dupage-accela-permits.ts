import rows from '../data/dupage-accela-pilot.json' with { type: 'json' };
import type { Permit } from '../domain/types.ts';

export const ACCELA_PERMIT_SOURCE = 'DuPage County Accela';
export const ACCELA_VERIFIED_AT = '2026-12-06T21:32:00Z';

export const accelaPilot = rows.map((row) => ({ ...row, propertyId: `il-dupage:${row.pin}` }));

export function accelaPermit(record: (typeof accelaPilot)[number]): Permit {
  return {
    id: `dupage-accela:${record.number}`,
    number: record.number,
    issuedOn: record.issuedOn,
    description: 'Residential reroof, reside or replacement permit',
    kind: 'other',
    source: { source: 'dupage-accela-permits', label: ACCELA_PERMIT_SOURCE, retrievedAt: ACCELA_VERIFIED_AT }
  };
}
