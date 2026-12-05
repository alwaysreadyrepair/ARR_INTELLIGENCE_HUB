import { readFile } from 'node:fs/promises';
import { GetBucketVersioningCommand, GetObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import type { SeoSnapshot } from '../domain/seo.ts';
import type { TrafficSnapshot } from '../domain/traffic.ts';

type Snapshots = { seo: SeoSnapshot; traffic: TrafficSnapshot };
export type SnapshotKind = keyof Snapshots;
export type SnapshotEnvironment = 'staging' | 'production';
export type ReadSnapshot = (kind: SnapshotKind) => Promise<unknown>;

export const snapshotFile = (kind: SnapshotKind) => `.${kind}/snapshot.json`;
export const snapshotKey = (environment: SnapshotEnvironment, kind: SnapshotKind) =>
  `${environment}/${kind}/snapshot.json`;

export function snapshotEnvironment(name: string): SnapshotEnvironment {
  if (name === 'staging' || name === 'production') return name;
  throw new Error('Snapshot environment must be staging or production.');
}

function parseSnapshot(raw: string, kind: SnapshotKind): unknown {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(`The ${kind} snapshot is malformed JSON.`);
  }
  if (value === null) throw new Error(`The ${kind} snapshot contains no report data.`);
  return value;
}

export function validateSnapshot<K extends SnapshotKind>(kind: K, value: unknown): Snapshots[K] {
  const snapshot = value as Record<string, unknown> | null;
  if (snapshot?.version !== 1) throw new Error(`The ${kind} snapshot version ${String(snapshot?.version)} is unsupported.`);
  if (typeof snapshot.takenAt !== 'string' || !Number.isFinite(Date.parse(snapshot.takenAt))) {
    throw new Error(`The ${kind} snapshot has an invalid takenAt timestamp.`);
  }
  const rows = kind === 'seo'
    ? ['rankings', 'local', 'ai', 'keywords', 'competitors', 'spend']
    : ['days', 'crawlers'];
  const target = kind === 'seo'
    ? Array.isArray((snapshot.targets as Record<string, unknown> | undefined)?.keywords)
    : typeof snapshot.zone === 'string';
  if (!target || rows.some((key) => !Array.isArray(snapshot[key]))) {
    throw new Error(`The ${kind} snapshot is missing required report data.`);
  }
  return value as Snapshots[K];
}

export function decodeSnapshot<K extends SnapshotKind>(kind: K, raw: string): Snapshots[K] {
  return validateSnapshot(kind, parseSnapshot(raw, kind));
}

let sharedS3: S3Client | undefined;

export function createSnapshotS3(bucket: string | undefined, client?: S3Client) {
  if (!bucket?.trim()) throw new Error('S3 snapshot storage is not configured. Set SNAPSHOT_BUCKET.');
  const Bucket = bucket.trim();
  const s3 = client ?? (sharedS3 ??= new S3Client({ maxAttempts: 2 }));
  return {
    bucket: Bucket,
    async get(Key: string, VersionId?: string) {
      try {
        const object = await s3.send(new GetObjectCommand({ Bucket, Key, VersionId }), { abortSignal: AbortSignal.timeout(15_000) });
        const raw = await object.Body?.transformToString();
        if (raw === undefined || !object.ETag) throw new Error('Missing body or ETag.');
        return { raw, etag: object.ETag, versionId: object.VersionId };
      } catch (error) {
        if (error instanceof S3ServiceException && (error.name === 'NoSuchKey' || (VersionId && error.name === 'NoSuchVersion'))) {
          return null;
        }
        throw snapshotS3Error('read', error);
      }
    },
    async put(Key: string, raw: string, previousEtag: string | null) {
      try {
        const versioning = await s3.send(new GetBucketVersioningCommand({ Bucket }), { abortSignal: AbortSignal.timeout(15_000) });
        if (versioning.Status !== 'Enabled') throw new Error('Snapshot bucket versioning must be enabled.');
        const result = await s3.send(new PutObjectCommand({
          Bucket, Key, Body: raw, ContentType: 'application/json',
          ...(previousEtag === null ? { IfNoneMatch: '*' } : { IfMatch: previousEtag })
        }), { abortSignal: AbortSignal.timeout(60_000) });
        if (!result.ETag) throw new Error('S3 returned no ETag. Pull the live snapshot before retrying.');
        return { etag: result.ETag, versionId: result.VersionId };
      } catch (error) {
        if (error instanceof S3ServiceException && [409, 412].includes(error.$metadata.httpStatusCode ?? 0)) {
          throw new Error('The live snapshot changed since the pull. Pull it and refresh again before publishing.', { cause: error });
        }
        throw snapshotS3Error('publish', error);
      }
    }
  };
}

function snapshotS3Error(action: string, error: unknown) {
  const detail = error instanceof S3ServiceException ? error.name : error instanceof Error ? error.message : 'unexpected error';
  return new Error(`Could not ${action} S3 snapshot: ${detail}`, { cause: error });
}

export function createSnapshotReader(env: Record<string, string | undefined>): ReadSnapshot {
  return async (kind) => {
    if (env.SNAPSHOT_STORE === 'local' && !env.ECS_CONTAINER_METADATA_URI_V4) {
      const raw = await readFile(snapshotFile(kind), 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      return raw === null ? null : parseSnapshot(raw, kind);
    }
    const environment = snapshotEnvironment(env.SNAPSHOT_ENVIRONMENT ?? 'production');
    const current = await createSnapshotS3(env.SNAPSHOT_BUCKET).get(snapshotKey(environment, kind));
    return current === null ? null : parseSnapshot(current.raw, kind);
  };
}
