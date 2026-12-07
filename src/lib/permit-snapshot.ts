import type { Permit, SourceId } from '../domain/types.ts';
import { createSnapshotS3, snapshotEnvironment } from './snapshots.ts';

export interface PublishedPermits {
  permits: Permit[];
  dataAsOf: string;
  covered?: boolean;
  issuedSince?: string;
  issuedThrough?: string;
}

export type ReadPermits = (pin: string) => Promise<PublishedPermits | null>;

interface Manifest {
  version: number;
  release: string;
  dataAsOf: string;
  prefixes: string[];
  issuedSince?: string;
  issuedThrough?: string;
}

interface PermitRow {
  id: string;
  issuedOn: string;
  number?: string;
  description?: string;
  kind?: Permit['kind'];
}

interface SnapshotFormat {
  path: string;
  source: SourceId;
  label: string;
  pin: RegExp;
  requirePublishedParcel?: boolean;
}

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HVAC = /\b(?:hvac|furnaces?|boilers?|heat[ -]pumps?|air[ -]condition(?:ing|ers?)|central air|a\s*\/\s*c)\b/i;

export function publishedPermitKind({ kind, description }: Pick<PermitRow, 'kind' | 'description'>): Permit['kind'] {
  return kind ?? (description ? (HVAC.test(description) ? 'hvac' : 'other') : 'unknown');
}

export function createPermitSnapshotReader(
  env: Record<string, string | undefined>,
  format: SnapshotFormat,
  read = async (key: string) => (await createSnapshotS3(env.SNAPSHOT_BUCKET).get(key))?.raw ?? null
): ReadPermits {
  return async (pin) => {
    if (!format.pin.test(pin) || !env.SNAPSHOT_BUCKET?.trim()) return null;
    const root = `${snapshotEnvironment(env.SNAPSHOT_ENVIRONMENT ?? 'production')}/permits/${format.path}`;
    const raw = await read(`${root}/current.json`);
    if (raw == null) return null;
    const manifest = JSON.parse(raw) as Manifest | null;
    if (manifest?.version !== 1 || !/^\d{8}T\d{12}Z$/.test(manifest.release) ||
        !Number.isFinite(Date.parse(manifest.dataAsOf)) || !Array.isArray(manifest.prefixes) ||
        (format.requirePublishedParcel && !CALENDAR_DATE.test(manifest.issuedSince ?? '')) ||
        (manifest.issuedThrough != null && (!manifest.issuedSince || !CALENDAR_DATE.test(manifest.issuedThrough) ||
          manifest.issuedThrough < manifest.issuedSince))) {
      throw new Error(`The ${format.label} snapshot manifest is invalid.`);
    }
    const { dataAsOf, issuedSince, issuedThrough } = manifest;
    const prefix = pin.slice(0, 3);
    const empty = { permits: [], dataAsOf };
    const uncovered = format.requirePublishedParcel ? { ...empty, covered: false } : empty;
    if (!manifest.prefixes.includes(prefix)) return uncovered;
    const shard = await read(`${root}/releases/${manifest.release}/${prefix}.json`);
    if (shard == null) throw new Error(`The ${format.label} snapshot is missing a shard.`);
    const group = JSON.parse(shard) as Record<string, PermitRow[]> | null;
    if (!group || typeof group !== 'object' || Array.isArray(group)) throw new Error(`The ${format.label} snapshot shard is invalid.`);
    if (!Object.hasOwn(group, pin)) return uncovered;
    const data = group[pin];
    if (!Array.isArray(data)) throw new Error(`The ${format.label} history is invalid.`);
    const source = { source: format.source, label: format.label, retrievedAt: dataAsOf };
    const permits = data.map((permit): Permit => ({
      id: permit.id, issuedOn: permit.issuedOn, number: permit.number,
      description: permit.description || 'Work description unavailable',
      kind: publishedPermitKind(permit), source
    }));
    return format.requirePublishedParcel
      ? { permits, dataAsOf, issuedSince, ...(issuedThrough ? { issuedThrough } : {}), covered: true }
      : { permits, dataAsOf };
  };
}
