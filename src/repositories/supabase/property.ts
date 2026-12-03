/* PropertyRepository over the pre-joined `hub_service_property_snapshot` matview. Filtering, sorting, counting and
 * paging all run in PostgREST, never in the Worker — the snapshot is ~780k rows. Row→domain mapping is in map.ts. */
import type { Property, PropertyDetail } from '../../domain/types.ts';
import type { Page, PropertyQuery, PropertyRepository } from '../types.ts';
import { supabaseDb, type SupabaseEnv } from './client.ts';
import { mapDetail, mapProperty, sanitizeTerm, SORT_COLUMN, storiesToDb, type SnapshotRow } from './map.ts';

const SNAPSHOT = 'hub_service_property_snapshot';
const COLUMNS =
  'property_key,parcel_id,county,township,zip,address_line,city,address_zip,source_year,updated_at,year_built,sqft,stories,heating_type,central_air,basement,fact_source,fact_updated_at';

/** Apply every PropertyQuery filter to a PostgREST builder. Shared by search and (minus paging) any future count. */
function applyFilters<T>(qb: T, q: PropertyQuery): T {
  // supabase-js builders are chainable and mutate-and-return `this`; the cast keeps the call sites readable.
  let b = qb as any;
  if (q.q) {
    const term = sanitizeTerm(q.q);
    const digits = q.q.replace(/\D/g, '');
    if (term || digits) {
      const ors = [term && `address_line.ilike.*${term}*`, digits && `parcel_id.ilike.*${digits}*`].filter(Boolean);
      b = b.or(ors.join(','));
    }
  }
  if (q.zip) b = b.eq('address_zip', q.zip);
  if (q.city) b = b.eq('city', q.city);
  if (q.township) b = b.eq('township', q.township);
  if (q.county) b = b.eq('county', q.county);
  if (q.yearBuiltMin != null) b = b.gte('year_built', q.yearBuiltMin);
  if (q.yearBuiltMax != null) b = b.lte('year_built', q.yearBuiltMax);
  if (q.sqftMin != null) b = b.gte('sqft', q.sqftMin);
  if (q.sqftMax != null) b = b.lte('sqft', q.sqftMax);
  if (q.stories) b = b.eq('stories', storiesToDb(q.stories));
  if (q.heatingType) b = b.eq('heating_type', q.heatingType);
  if (q.centralAir === 'yes') b = b.eq('central_air', true);
  else if (q.centralAir === 'no') b = b.eq('central_air', false);
  else if (q.centralAir === 'unknown') b = b.is('central_air', null);
  if (q.basement === 'unknown') b = b.is('basement', null);
  else if (q.basement) b = b.ilike('basement', `${q.basement}%`); // assessor text, e.g. 'Partial'
  if (q.source) b = b.eq('fact_source', q.source);
  // shortcut: no permits table yet, so noHvacPermitSince matches every home and is not applied. Add the join when
  // permits load (every property then has lastHvacPermitOn and the filter becomes real).
  return b as T;
}

export function supabasePropertyRepository(env: SupabaseEnv, accessToken: string | undefined): PropertyRepository {
  // Build the client lazily and once. Construction never touches Supabase, so the factory can return repositories
  // even when it is unconfigured; a missing URL/key then surfaces as a rejected query, not a thrown factory call.
  let client: ReturnType<typeof supabaseDb> | undefined;
  const db = () => (client ??= supabaseDb(env, accessToken));
  return {
    async search(q: PropertyQuery): Promise<Page<Property>> {
      const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 25));
      const page = Math.max(1, q.page ?? 1);
      const from = (page - 1) * pageSize;
      const column = SORT_COLUMN[q.sort ?? 'address'];
      let qb = db().from(SNAPSHOT).select(COLUMNS, { count: 'exact' });
      qb = applyFilters(qb, q);
      qb = qb.order(column, { ascending: q.dir !== 'desc', nullsFirst: false }).range(from, from + pageSize - 1);
      const { data, error, count } = await qb;
      if (error) throw new Error(`properties.search: ${error.message}`);
      return { items: (data as SnapshotRow[]).map(mapProperty), total: count ?? 0, page, pageSize };
    },

    async get(id: string): Promise<PropertyDetail | null> {
      const { data, error } = await db().from(SNAPSHOT).select(COLUMNS).eq('property_key', id).maybeSingle();
      if (error) throw new Error(`properties.get: ${error.message}`);
      return data ? mapDetail(data as SnapshotRow) : null;
    },

    async facets(): Promise<{ zips: string[]; cities: string[]; townships: string[] }> {
      // One row of arrays from the hub_property_facets view (distinct values over the snapshot).
      const { data, error } = await db().from('hub_property_facets').select('zips,cities,townships').maybeSingle();
      if (error) throw new Error(`properties.facets: ${error.message}`);
      const r = (data ?? {}) as { zips?: string[]; cities?: string[]; townships?: string[] };
      return { zips: r.zips ?? [], cities: r.cities ?? [], townships: r.townships ?? [] };
    }
  };
}
