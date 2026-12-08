import { mockRepositories } from './mock/index.ts';
import { mockSeoRepository } from './mock/seo.ts';
import { mockTrafficRepository } from './mock/traffic.ts';
import { mockListingsRepository } from './mock/listings.ts';
import { mockCompetitorWatch } from '../data/mock/competitor-watch.ts';
import { seoRepositoryFrom } from './seo.ts';
import { trafficRepositoryFrom } from './traffic.ts';
import { supabaseRepositories } from './supabase.ts';
import { validateSnapshot, type ReadSnapshot, type SnapshotKind } from '../lib/snapshots.ts';
import { mockBillingRepository } from './mock/billing.ts';
import type { BillingRepository, ListingsRepository, Repositories, SeoRepository, TrafficRepository } from './types.ts';

type HubEnv = Record<string, string | undefined>;

/* A misconfigured live connection surfaces an error in each data panel. */
export function getRepositories(env: HubEnv | undefined, read?: ReadSnapshot): Repositories {
  const source = (env?.DATA_SOURCE ?? 'mock').toLowerCase();
  let base: Omit<Repositories, 'seo' | 'traffic' | 'analytics' | 'rybbit' | 'aeoTracker' | 'listings' | 'competitorWatch' | 'billing'>;
  try {
    if (source === 'mock') base = mockRepositories();
    else if (source === 'supabase') base = supabaseRepositories(env ?? {});
    else throw new Error(`Unknown DATA_SOURCE "${source}". Expected "mock" or "supabase".`);
  } catch (cause) {
    base = failingRepositories('supabase', cause instanceof Error ? cause.message : 'Live property data is unavailable.');
  }
  return Object.assign(Object.create(base) as Repositories, {
    kind: base.kind,
    seo: getSeoRepository(env, read),
    traffic: getTrafficRepository(env, read),
    listings: getListingsRepository(env, read),
    analytics: () => env?.ANALYTICS_DATA_SOURCE === 'snapshot' ? loadSnapshot('analytics', read) : Promise.resolve(null),
    rybbit: () => env?.RYBBIT_DATA_SOURCE === 'snapshot' ? loadSnapshot('rybbit', read) : Promise.resolve(null),
    aeoTracker: () => env?.SEO_DATA_SOURCE === 'snapshot' ? loadSnapshot('aeo', read) : Promise.resolve(null),
    competitorWatch: () => (env?.SEO_DATA_SOURCE ?? 'mock').toLowerCase() === 'snapshot' ? loadSnapshot('watch', read) : Promise.resolve(mockCompetitorWatch(new Date())),
    billing: getBillingRepository(env, read)
  });
}

/* Each reporting repository reads its snapshot independently of the property-data source. */
export function getSeoRepository(env: HubEnv | undefined, read?: ReadSnapshot): SeoRepository {
  const source = (env?.SEO_DATA_SOURCE ?? 'mock').toLowerCase();
  if (source === 'mock') return mockSeoRepository();
  if (source === 'snapshot') return seoRepositoryFrom('snapshot', () => loadSnapshot('seo', read));
  return seoRepositoryFrom('snapshot', () => Promise.reject(new Error(`Unknown SEO_DATA_SOURCE "${source}". Expected "mock" or "snapshot".`)));
}

export function getTrafficRepository(env: HubEnv | undefined, read?: ReadSnapshot): TrafficRepository {
  const source = (env?.TRAFFIC_DATA_SOURCE ?? 'mock').toLowerCase();
  if (source === 'mock') return mockTrafficRepository();
  if (source === 'snapshot') return trafficRepositoryFrom('snapshot', () => loadSnapshot('traffic', read));
  return trafficRepositoryFrom('snapshot', () => Promise.reject(new Error(`Unknown TRAFFIC_DATA_SOURCE "${source}". Expected "mock" or "snapshot".`)));
}

export function getListingsRepository(env: HubEnv | undefined, read?: ReadSnapshot): ListingsRepository {
  const source = (env?.LISTINGS_DATA_SOURCE ?? 'mock').toLowerCase();
  if (source === 'mock') return mockListingsRepository();
  if (source === 'snapshot') return { kind: 'snapshot', snapshot: () => loadSnapshot('listings', read) };
  return { kind: 'snapshot', snapshot: () => Promise.reject(new Error(`Unknown LISTINGS_DATA_SOURCE "${source}". Expected "mock" or "snapshot".`)) };
}

export function getBillingRepository(env: HubEnv | undefined, read?: ReadSnapshot): BillingRepository {
  const source = (env?.BILLING_DATA_SOURCE ?? 'mock').toLowerCase();
  if (source === 'mock') return mockBillingRepository();
  // One read per repository instance (one per request), however many panels ask.
  let pending: ReturnType<BillingRepository['snapshot']> | null = null;
  const snapshot = source === 'snapshot'
    ? () => (pending ??= loadSnapshot('billing', read))
    : () => Promise.reject(new Error(`Unknown BILLING_DATA_SOURCE "${source}". Expected "mock" or "snapshot".`));
  return { kind: 'snapshot', snapshot };
}

async function loadSnapshot<K extends SnapshotKind>(kind: K, read: ReadSnapshot | undefined) {
  if (!read) throw new Error('S3 snapshot storage is not configured.');
  const snapshot = await read(kind);
  return snapshot === null ? null : validateSnapshot(kind, snapshot);
}

function failingRepositories(kind: Repositories['kind'], message: string): Repositories {
  const failingRepo = new Proxy({}, { get: () => () => Promise.reject(new Error(message)) });
  return new Proxy({ kind } as Repositories, { get: (target, prop) => (prop === 'kind' ? target.kind : failingRepo) });
}

export type { Repositories } from './types.ts';
