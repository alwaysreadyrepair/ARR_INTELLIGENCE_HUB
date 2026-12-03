/* CoverageRepository over the pre-built `hub_coverage` view, which already rolls the snapshot up into
 * CoverageArea-shaped rows (one per service-area ZIP and one per township). The repo only maps snake_case to
 * the domain shape and nests the `missing` / `tile` groups. */
import type { CoverageArea, County } from '../../domain/types.ts';
import type { CoverageRepository } from '../types.ts';
import { supabaseDb, type SupabaseEnv } from './client.ts';

const COLUMNS =
  'id,kind,name,county,township_id,homes_indexed,parcels_expected,last_refreshed_at,source_year,source,missing_sqft,missing_year_built,missing_stories,missing_heating_type,tile_col,tile_row';

interface CoverageRow {
  id: string; kind: CoverageArea['kind']; name: string; county: County; township_id: string | null;
  homes_indexed: number; parcels_expected: number | null; last_refreshed_at: string | null;
  source_year: number | null; source: CoverageArea['source'];
  missing_sqft: number; missing_year_built: number; missing_stories: number; missing_heating_type: number;
  tile_col: number; tile_row: number;
}

const mapCoverage = (r: CoverageRow): CoverageArea => ({
  id: r.id, kind: r.kind, name: r.name, county: r.county, townshipId: r.township_id,
  homesIndexed: r.homes_indexed, parcelsExpected: r.parcels_expected, lastRefreshedAt: r.last_refreshed_at,
  sourceYear: r.source_year, source: r.source,
  missing: { sqft: r.missing_sqft, yearBuilt: r.missing_year_built, stories: r.missing_stories, heatingType: r.missing_heating_type },
  tile: { col: r.tile_col, row: r.tile_row }
});

export function supabaseCoverageRepository(env: SupabaseEnv, accessToken: string | undefined): CoverageRepository {
  let client: ReturnType<typeof supabaseDb> | undefined;
  const db = () => (client ??= supabaseDb(env, accessToken));
  return {
    async list(f = {}) {
      let qb = db().from('hub_coverage').select(COLUMNS);
      if (f.kind) qb = qb.eq('kind', f.kind);
      if (f.county) qb = qb.eq('county', f.county);
      const { data, error } = await qb;
      if (error) throw new Error(`coverage.list: ${error.message}`);
      return (data as CoverageRow[]).map(mapCoverage);
    },
    async get(id) {
      const { data, error } = await db().from('hub_coverage').select(COLUMNS).eq('id', id).maybeSingle();
      if (error) throw new Error(`coverage.get: ${error.message}`);
      return data ? mapCoverage(data as CoverageRow) : null;
    }
  };
}
