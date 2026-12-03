/* Pure mapping between the `hub_service_property_snapshot` read-model row and the Hub's domain `Property`.
 * No database client here, so these are unit-testable without a connection (see map.test.ts). The snapshot
 * matview is built by the pricing app's loaders and is already one row per property with the facts joined in. */
import type {
  Basement, CentralAir, County, HeatingType, Property, PropertyDetail, SourceId, SourceRef, Stories
} from '../../domain/types.ts';

/** One row of public.hub_service_property_snapshot (only the columns the Hub reads). */
export interface SnapshotRow {
  property_key: string;
  parcel_id: string;
  county: string;
  township: string | null;
  zip: string | null;
  address_line: string;
  city: string | null;
  address_zip: string | null;
  source_year: number | null;
  updated_at: string | null;
  year_built: number | null;
  sqft: number | null;
  stories: string | null;
  heating_type: string | null;
  central_air: boolean | null;
  basement: string | null;
  fact_source: string | null;
  fact_updated_at: string | null;
}

const HEATING: ReadonlySet<HeatingType> = new Set(['forced-air-gas', 'boiler', 'electric', 'heat-pump', 'other', 'unknown']);
const SOURCES: ReadonlySet<SourceId> = new Set(['cook-assessor', 'cook-permits', 'will-assessor', 'dupage-assessor', 'manual', 'noaa-ncei', 'nws', 'sera']);
const COUNTY_LABEL: Record<County, string> = { cook: 'Cook', will: 'Will', dupage: 'DuPage' };

/** Snapshot `stories` is the county code ('1' | '1.5' | '2' | '3'); the domain writes '3' as '3+'. */
export function mapStories(v: string | null): Stories | null {
  if (v === '3') return '3+';
  return v === '1' || v === '1.5' || v === '2' || v === 'split' ? v : null;
}
/** Inverse of mapStories, for turning a filter value back into a column value. */
export function storiesToDb(v: Stories): string {
  return v === '3+' ? '3' : v;
}

/** Snapshot `basement` is the assessor's free text ('Full', 'Partial', 'Crawl', 'Slab', …). */
export function mapBasement(v: string | null): Basement {
  const s = (v ?? '').toLowerCase();
  if (s.startsWith('full')) return 'full';
  if (s.startsWith('part')) return 'partial';
  if (s.startsWith('crawl')) return 'crawl';
  if (s.startsWith('slab')) return 'slab';
  return 'unknown';
}

export function mapCentralAir(v: boolean | null): CentralAir {
  return v === true ? 'yes' : v === false ? 'no' : 'unknown';
}

function heatingOf(v: string | null): HeatingType {
  return v && HEATING.has(v as HeatingType) ? (v as HeatingType) : 'unknown';
}

function sourceOf(row: SnapshotRow): SourceRef {
  const county = (row.county as County) in COUNTY_LABEL ? (row.county as County) : 'cook';
  const source = row.fact_source && SOURCES.has(row.fact_source as SourceId) ? (row.fact_source as SourceId) : 'manual';
  const label = `${COUNTY_LABEL[county]} County Assessor${row.source_year ? ` — ${row.source_year}` : ''}`;
  return { source, label, retrievedAt: row.fact_updated_at ?? row.updated_at ?? '', sourceYear: row.source_year ?? undefined };
}

export function mapProperty(row: SnapshotRow): Property {
  return {
    id: row.property_key,
    pin: row.parcel_id,
    address: row.address_line,
    city: row.city ?? '',
    zip: row.address_zip ?? row.zip ?? '',
    township: row.township ?? '',
    county: (row.county as County) in COUNTY_LABEL ? (row.county as County) : 'cook',
    yearBuilt: row.year_built,
    sqft: row.sqft,
    stories: mapStories(row.stories),
    heatingType: heatingOf(row.heating_type),
    centralAir: mapCentralAir(row.central_air),
    basement: mapBasement(row.basement),
    // No permits table yet, so no HVAC permit is known. The Markets "aging homes" filter reads this too.
    lastHvacPermitOn: null,
    // Weather rolls up by area; the snapshot carries no weather-area id, and Property never stores weather itself.
    weatherAreaId: '',
    primarySource: sourceOf(row),
    lastRefreshedAt: row.fact_updated_at ?? row.updated_at ?? ''
  };
}

/** Detail adds the per-property history arrays. Those sources (permits, sales, prior releases, manual overrides)
 *  are not loaded into Supabase yet, so they come back empty until their tables exist. */
export function mapDetail(row: SnapshotRow): PropertyDetail {
  return { ...mapProperty(row), permits: [], sales: [], overrides: [], versions: [] };
}

/** Strip characters that are syntactically meaningful to a PostgREST filter, so a search term can never break out
 *  of the `ilike` it is placed in. Keeps letters, digits and spaces — enough for an address or a PIN. */
export function sanitizeTerm(q: string): string {
  return q.replace(/[^a-z0-9 ]/gi, ' ').replace(/\s+/g, ' ').trim();
}

/** The snapshot column a `PropertyQuery.sort` maps to. */
export const SORT_COLUMN: Record<NonNullable<import('../types.ts').PropertyQuery['sort']>, string> = {
  address: 'address_line',
  yearBuilt: 'year_built',
  sqft: 'sqft',
  lastRefreshedAt: 'fact_updated_at'
};
