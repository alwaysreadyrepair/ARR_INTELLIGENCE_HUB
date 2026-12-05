import type { Permit } from '../domain/types.ts';
import { createSnapshotS3, snapshotEnvironment } from './snapshots.ts';

export const COOK_PERMIT_SOURCE = 'Cook County Assessor permit records';
export const COOK_PERMIT_CATALOG = 'https://datacatalog.cookcountyil.gov/d/6yjf-dfxs';

interface PublishedCookPermits {
  permits: Permit[];
  dataAsOf: string;
}

export type ReadCookPermits = (pin: string) => Promise<PublishedCookPermits | null>;

export function normalizeCookPin(raw: string): string | null {
  const digits = raw.replace(/[- ]/g, '');
  return /^\d{10,14}$/.test(digits) ? digits.padStart(14, '0') : null;
}

interface Manifest {
  version: number;
  release: string;
  dataAsOf: string;
  prefixes: string[];
}

interface PermitRow {
  id: string;
  issuedOn: string;
  number?: string;
  description?: string;
}

const HVAC = /\b(?:hvac|furnaces?|boilers?|heat[ -]pumps?|air[ -]condition(?:ing|ers?)|central air|a\s*\/\s*c)\b/i;

export function createCookPermitReader(
  env: Record<string, string | undefined>,
  read = async (key: string) => (await createSnapshotS3(env.SNAPSHOT_BUCKET).get(key))?.raw ?? null
): ReadCookPermits {
  return async (pin) => {
    if (!/^\d{14}$/.test(pin) || !env.SNAPSHOT_BUCKET?.trim()) return null;
    const root = `${snapshotEnvironment(env.SNAPSHOT_ENVIRONMENT ?? 'production')}/permits/cook`;
    const raw = await read(`${root}/current.json`);
    if (raw == null) return null;
    const manifest = JSON.parse(raw) as Manifest | null;
    if (manifest?.version !== 1 || !/^\d{8}T\d{12}Z$/.test(manifest.release) ||
        !Number.isFinite(Date.parse(manifest.dataAsOf)) || !Array.isArray(manifest.prefixes)) {
      throw new Error('The Cook County permit snapshot manifest is invalid.');
    }
    const { dataAsOf } = manifest;
    const prefix = pin.slice(0, 3);
    if (!manifest.prefixes.includes(prefix)) return { permits: [], dataAsOf };
    const shard = await read(`${root}/releases/${manifest.release}/${prefix}.json`);
    if (shard == null) throw new Error('The Cook County permit snapshot is missing a shard.');
    const group = JSON.parse(shard) as Record<string, PermitRow[]> | null;
    if (!group || typeof group !== 'object' || Array.isArray(group)) throw new Error('The Cook County permit snapshot shard is invalid.');
    const data = group[pin] ?? [];
    if (!Array.isArray(data)) throw new Error('The Cook County permit history is invalid.');
    const source = { source: 'cook-permits' as const, label: COOK_PERMIT_SOURCE, retrievedAt: dataAsOf };
    const permits = data.map((permit): Permit => ({
      id: permit.id, issuedOn: permit.issuedOn, number: permit.number,
      description: permit.description || 'Work description unavailable',
      kind: permit.description ? (HVAC.test(permit.description) ? 'hvac' : 'other') : 'unknown', source
    }));
    return { permits, dataAsOf };
  };
}
