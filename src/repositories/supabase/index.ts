/* Supabase repositories. `properties`, `markets` and `coverage` read real data; the remaining aggregate-heavy repos
 * (weather, demand, …) each need a SQL view or RPC first (README, "Connecting Supabase"), so until then they reject
 * with a clear reason and the panel shows its error state rather than a mock number. seo/traffic are set by the
 * factory in ./index.ts and never read from here. */
import type { Repositories } from '../types.ts';
import type { SupabaseEnv } from './client.ts';
import { supabaseCoverageRepository } from './coverage.ts';
import { supabaseMarketRepository } from './market.ts';
import { supabasePropertyRepository } from './property.ts';

const pending = (name: string) =>
  new Proxy({}, { get: () => () => Promise.reject(new Error(`The Supabase ${name} repository is not implemented yet. See README "Connecting Supabase".`)) });

export function supabaseRepositories(env: SupabaseEnv, accessToken: string | undefined): Repositories {
  return {
    kind: 'supabase',
    properties: supabasePropertyRepository(env, accessToken),
    markets: supabaseMarketRepository(env, accessToken),
    coverage: supabaseCoverageRepository(env, accessToken),
    weather: pending('weather'),
    demand: pending('demand'),
    ingestion: pending('ingestion'),
    quality: pending('quality'),
    projects: pending('projects'),
    audit: pending('audit'),
    seo: pending('seo'),
    traffic: pending('traffic')
  } as unknown as Repositories;
}
