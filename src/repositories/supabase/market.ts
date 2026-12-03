/* MarketRepository. Every aggregate runs in Postgres (functions in the hub_market_profile_functions migration),
 * never as a reduce over the ~780k-row snapshot: hub_housing_profile returns a ready-made HousingProfile as jsonb,
 * hub_housing_profiles returns one per township, hub_age_count does the age/permit count. See README
 * "Connecting Supabase". withHvacPermit is 0 and noPermitSince is a no-op until a permits table loads. */
import type { HousingProfile, MarketRepository, TerritoryFilter } from '../types.ts';
import { supabaseDb, type SupabaseEnv } from './client.ts';

export function supabaseMarketRepository(env: SupabaseEnv, accessToken: string | undefined): MarketRepository {
  let client: ReturnType<typeof supabaseDb> | undefined;
  const db = () => (client ??= supabaseDb(env, accessToken));
  return {
    async profile(f: TerritoryFilter) {
      const { data, error } = await db().rpc('hub_housing_profile', { p_territory: f.territory ?? null, p_source: f.source ?? null });
      if (error) throw new Error(`markets.profile: ${error.message}`);
      return data as HousingProfile;
    },
    async compareTerritories(f) {
      const { data, error } = await db().rpc('hub_housing_profiles', { p_source: f.source ?? null });
      if (error) throw new Error(`markets.compareTerritories: ${error.message}`);
      return (data as { territory: string; profile: HousingProfile }[])
        .map((r) => r.profile)
        .filter((p) => p.homes > 0)
        .sort((a, b) => b.homes - a.homes);
    },
    async countByAgeAndPermit(f) {
      const { data, error } = await db().rpc('hub_age_count', { p_territory: f.territory ?? null, p_source: f.source ?? null, p_built_before: f.builtBefore });
      if (error) throw new Error(`markets.countByAgeAndPermit: ${error.message}`);
      return data as { matching: number; of: number };
    },
    async snapshotCount() {
      return 1; // one snapshot (the matview); trends need a second load.
    }
  };
}
