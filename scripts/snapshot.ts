/* Move reporting snapshots between the working directory and versioned S3. */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createSnapshotS3, decodeSnapshot, isSnapshotKind, snapshotEnvironment, snapshotFile, snapshotKey } from '../src/lib/snapshots.ts';

const usage = [
  'npm run snapshot -- pull seo|traffic|analytics|rybbit|aeo|listings|watch|billing staging|production [--first-run]',
  'npm run snapshot -- push seo|traffic|analytics|rybbit|aeo|listings|watch|billing staging|production [--first-run|--rollback]',
  'npm run snapshot -- rollback seo|traffic|analytics|rybbit|aeo|listings|watch|billing staging|production <version-id>'
].join('\n');

interface PullStamp {
  bucket: string;
  key: string;
  etag: string | null;
  size: number;
}

async function main() {
  const [action, kind, name, flag, ...extra] = process.argv.slice(2);
  if (!isSnapshotKind(kind) || !name || extra.length ||
      !(action === 'pull' && (!flag || flag === '--first-run') ||
        action === 'push' && (!flag || flag === '--first-run' || flag === '--rollback') ||
        action === 'rollback' && flag && !flag.startsWith('--'))) {
    throw new Error(usage);
  }

  const environment = snapshotEnvironment(name);
  if (process.env.SNAPSHOT_ENVIRONMENT && process.env.SNAPSHOT_ENVIRONMENT !== environment) {
    throw new Error('The requested environment differs from SNAPSHOT_ENVIRONMENT.');
  }

  const file = snapshotFile(kind);
  const stampFile = `.${kind}/pulled.json`;
  const key = snapshotKey(environment, kind);
  const storage = createSnapshotS3(process.env.SNAPSHOT_BUCKET);
  const first = flag === '--first-run';

  if (action === 'pull') {
    const current = await storage.get(key);
    if (current && first) throw new Error(`A live ${kind} snapshot already exists in ${environment}.`);
    if (!current && !first) throw new Error(`No live ${kind} snapshot in ${environment}. Use --first-run to seed it.`);
    if (current) decodeSnapshot(kind, current.raw);
    await mkdir(`.${kind}`, { recursive: true });
    // Invalidate the previous environment's pull record before replacing the shared working file.
    await rm(stampFile, { force: true });
    if (current) {
      await writeAtomically(file, current.raw);
    } else {
      const backup = `.${kind}/snapshot.before-first-run.${randomUUID()}.json`;
      await rename(file, backup).then(() => console.log(`Saved the local snapshot as ${backup}.`)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    const stamp: PullStamp = {
      bucket: storage.bucket, key, etag: current?.etag ?? null, size: Buffer.byteLength(current?.raw ?? '')
    };
    await writeAtomically(stampFile, JSON.stringify(stamp));
    console.log(current ? `Pulled ${file} from ${environment}.` : `No live snapshot in ${environment}. Ready to seed.`);
    return;
  }

  const rollback = action === 'rollback' || flag === '--rollback';
  const raw = action === 'rollback' ? (await storage.get(key, flag))?.raw : await readFile(file, 'utf8');
  if (raw === undefined) throw new Error('The requested snapshot version does not exist.');
  decodeSnapshot(kind, raw);

  let previousEtag: string | null;
  if (rollback) {
    previousEtag = (await storage.get(key))?.etag ?? null;
  } else {
    const stamp = await readStamp(stampFile);
    if (stamp.bucket !== storage.bucket || stamp.key !== key) {
      throw new Error('This snapshot was pulled from a different S3 bucket or environment. Pull the target first.');
    }
    if (first !== (stamp.etag === null)) throw new Error('Use --first-run on both pull and push when seeding a snapshot.');
    if (!first && kind !== 'analytics' && kind !== 'aeo' && Buffer.byteLength(raw) < stamp.size / 2) {
      throw new Error('The new snapshot is less than half the size of the version pulled. Publication stopped.');
    }
    previousEtag = stamp.etag;
  }

  const published = await storage.put(key, raw, previousEtag);
  const version = published.versionId ? ` (version ${published.versionId})` : '';
  console.log(`${rollback ? 'Restored' : 'Published'} the ${kind} snapshot in ${environment}${version}.`);
}

async function readStamp(file: string): Promise<PullStamp> {
  try {
    const stamp = JSON.parse(await readFile(file, 'utf8')) as PullStamp;
    if (typeof stamp.bucket === 'string' && typeof stamp.key === 'string' &&
        (stamp.etag === null || /^"[^"]+"$/.test(stamp.etag)) && Number.isSafeInteger(stamp.size) && stamp.size >= 0) {
      return stamp;
    }
  } catch {
    // An interrupted or older pull cannot authorize a publication.
  }
  throw new Error('Pull the target snapshot first. The local pull record is missing or invalid.');
}

async function writeAtomically(file: string, text: string) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, text, { mode: 0o600 });
  await rename(temporary, file);
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Snapshot transfer failed.');
  process.exitCode = 1;
});
