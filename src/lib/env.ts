import { existsSync } from 'node:fs';
import { snapshotStore, type SnapshotStore } from './snapshots.ts';

/* Server settings. Deployed, they're the container's environment (deploy.json via sst.config.ts); in `astro dev`,
 * `.env` fills in what the shell didn't set. */
if (import.meta.env.DEV && existsSync('.env')) process.loadEnvFile('.env');

const snapshots = snapshotStore(process.env.SNAPSHOT_BUCKET, import.meta.env.DEV);
type Settings = 'DATA_SOURCE' | 'SEO_DATA_SOURCE' | 'TRAFFIC_DATA_SOURCE' | 'AUTH_MODE' | 'HIDE_MOCK' | 'SUPABASE_URL' | 'SUPABASE_PUBLISHABLE_KEY' | 'SUPABASE_JWKS_URL';
export const env: Partial<Record<Settings, string>> & { SEO?: SnapshotStore; TRAFFIC?: SnapshotStore } = { ...process.env, SEO: snapshots, TRAFFIC: snapshots };
