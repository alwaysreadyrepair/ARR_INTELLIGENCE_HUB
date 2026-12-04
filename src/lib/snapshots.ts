import { readFile } from 'node:fs/promises';
import { GetObjectCommand, NoSuchKey, S3Client } from '@aws-sdk/client-s3';

/** The one method the SEO and Traffic repositories read snapshots through. */
export interface SnapshotStore { get(key: string, type: 'json'): Promise<unknown> }

const TTL_MS = 60_000; // a push shows up within a minute; snapshots change at most daily

/* Snapshot JSON by key (`seo:snapshot`, `traffic:snapshot`). Deployed: the S3 bucket in SNAPSHOT_BUCKET, cached per
 * container. In `astro dev` without a bucket: `.seo/snapshot.json` and `.traffic/snapshot.json` on disk. A missing
 * object is null (the panels say "no snapshot"); anything else throws. Neither: undefined, which the panels show as an error. */
export function snapshotStore(bucket: string | undefined, dev: boolean): SnapshotStore | undefined {
  if (!bucket) return dev ? { get: (key) => readFile(`.${key.split(':')[0]}/snapshot.json`, 'utf8').then(JSON.parse, missing((e) => (e as NodeJS.ErrnoException).code === 'ENOENT')) } : undefined;
  const s3 = new S3Client({});
  const cache = new Map<string, { at: number; value: Promise<unknown> }>();
  const load = (key: string) =>
    s3.send(new GetObjectCommand({ Bucket: bucket, Key: key })).then((r) => r.Body!.transformToString()).then(JSON.parse, missing((e) => e instanceof NoSuchKey));
  return {
    get(key) {
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
      const value = load(key);
      cache.set(key, { at: Date.now(), value });
      value.catch(() => cache.delete(key)); // don't cache a failure
      return value;
    }
  };
}

const missing = (is: (e: unknown) => boolean) => (e: unknown) => { if (is(e)) return null; throw e; };
