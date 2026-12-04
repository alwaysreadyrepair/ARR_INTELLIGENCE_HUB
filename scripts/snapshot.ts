/* Moves a snapshot between disk and a deployed stage's S3 snapshot bucket.
 *   npm run snapshot -- pull seo|traffic staging|production [--first-run]
 *   npm run snapshot -- push seo|traffic staging|production [--first-run | --rollback]
 * The bucket comes from SNAPSHOT_BUCKET_STAGING / SNAPSHOT_BUCKET_PRODUCTION (the deploy's snapshotBucket output),
 * from the shell or .env; AWS credentials from the usual places. Pull records which stage and live version it came
 * from; push refuses when either differs, so history can't be overwritten by a stale or wrong-stage file. --rollback
 * skips that check on purpose. Push copies live to a dated key first (expires after 90 days), then writes only if live
 * is still the version it read. --first-run needs proof that no snapshot exists. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const [action, kind = '', env = '', ...flags] = process.argv.slice(2);
const fail = (m: string): never => { console.error(m); process.exit(1); };
if (!['pull', 'push'].includes(action ?? '') || !['seo', 'traffic'].includes(kind) || !['staging', 'production'].includes(env) || flags.some((f) => !['--first-run', '--rollback'].includes(f)))
  fail('Usage: npm run snapshot -- pull|push seo|traffic staging|production [--first-run|--rollback]');
const bucketVar = `SNAPSHOT_BUCKET_${env.toUpperCase()}`;
const Bucket = process.env[bucketVar] || fail(`Set ${bucketVar} to the snapshotBucket output of \`npm run deploy -- ${env}\`.`);
const file = `.${kind}/snapshot.json`, stamp = `.${kind}/pulled.json`, key = `${kind}:snapshot`;
const s3 = new S3Client({});
const put = (Key: string, Body: string, only: { IfMatch?: string; IfNoneMatch?: string } = {}) => s3.send(new PutObjectCommand({ Bucket, Key, Body, ContentType: 'application/json', ...only }));
const valid = (s: string) => { const j = JSON.parse(s) as { takenAt?: unknown }; if (typeof j.takenAt !== 'string') throw new Error('not a snapshot (no takenAt)'); return s; };
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const attempt = async <T>(what: string, fn: () => Promise<T>): Promise<T> => { try { return await fn(); } catch (e) { return fail(`${what}: ${e instanceof Error ? e.message : e}`); } };

const first = flags.includes('--first-run'), rollback = flags.includes('--rollback');
const current = await attempt(`Could not read the live ${kind} snapshot`, async () => {
  try {
    const r = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
    return { text: valid(await r.Body!.transformToString()), etag: r.ETag! };
  } catch (e) { if (e instanceof NoSuchKey) return null; throw e; }
});
const live = current?.text ?? null;
if (first && current) fail(`A live ${kind} snapshot already exists in ${env}. Run without --first-run.`);
if (!first && !current) fail(`No live ${kind} snapshot in ${env}. Use --first-run if this is the first one.`);

if (action === 'pull') {
  mkdirSync(`.${kind}`, { recursive: true });
  if (live) writeFileSync(file, live); else rmSync(file, { force: true });
  writeFileSync(stamp, JSON.stringify({ env, live: live && hash(live) }));
  console.log(live ? `Pulled ${file} from ${env}` : `No live snapshot in ${env}; starting fresh.`);
} else {
  if (!existsSync(file)) fail(`${file} does not exist.`);
  const next = await attempt(file, async () => valid(readFileSync(file, 'utf8')));
  if (!rollback) {
    const from = existsSync(stamp) ? (JSON.parse(readFileSync(stamp, 'utf8')) as { env: string; live: string | null }) : fail('Pull first: there is no record of which live version this file builds on.');
    if (from.env !== env) fail(`This file was pulled from ${from.env}, not ${env}.`);
    if (from.live !== (live && hash(live))) fail(`The live ${env} snapshot changed since the pull. Pull and refresh again.`);
    if (live && next.length < live.length / 2) fail('The new snapshot is less than half the size of the live one. Not pushing.');
  }
  if (live) await attempt('Could not back up the live snapshot', () => put(`${kind}:backup:${new Date().toISOString()}`, live));
  // Conditional write: fails if someone else pushed since the read above.
  await attempt('Push failed', () => put(key, next, current ? { IfMatch: current.etag } : { IfNoneMatch: '*' }));
  writeFileSync(stamp, JSON.stringify({ env, live: hash(next) }));
  console.log(`Pushed ${file} to ${env}`);
}
