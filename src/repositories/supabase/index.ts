/* Supabase repositories. Only `properties` reads real data so far; the aggregate-heavy repos (markets, coverage,
 * weather, demand) each need a SQL view or RPC first (README, "Connecting Supabase"), so until then they reject with
 * a clear reason and the panel shows its error state rather than a mock number. seo/traffic are set by the factory
 * in ./index.ts and never read from here. */
import type { Repositories } from '../types.ts';
import { supabaseDb, type SupabaseEnv } from './client.ts';
import { supabasePropertyRepository } from './property.ts';

const pending = (name: string) =>
  new Proxy({}, { get: () => () => Promise.reject(new Error(`The Supabase ${name} repository is not implemented yet. See README "Connecting Supabase".`)) });

export function supabaseRepositories(env: SupabaseEnv, accessToken: string | undefined): Repositories {
  const db = supabaseDb(env, accessToken);
  return {
    kind: 'supabase',
    properties: supabasePropertyRepository(db),
    markets: pending('markets'),
    coverage: pending('coverage'),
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
