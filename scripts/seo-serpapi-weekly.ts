import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { S3ServiceException } from '@aws-sdk/client-s3';
import type { SeoSnapshot } from '../src/domain/seo.ts';
import { createSnapshotS3, decodeSnapshot, snapshotFile } from '../src/lib/snapshots.ts';

const TRACKED_DATASETS = ['rankings', 'local', 'ai'] as const;

export function weekStarting(now: Date): string {
  const chicagoDate = now.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const monday = new Date(`${chicagoDate}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return monday.toISOString().slice(0, 10);
}

export async function runWeeklySerpApi(
  snapshot: SeoSnapshot,
  now: Date,
  claim: (week: string) => Promise<boolean>,
  collectAndPublish: () => void
): Promise<'current' | 'claimed' | 'published'> {
  const week = weekStarting(now);
  const complete = snapshot.targets.trackingProvider === 'serpapi' && snapshot.rankings.length > 0 &&
    snapshot.local.length > 0 && snapshot.ai.some(answer => answer.via === 'serpapi' && answer.answered) &&
    TRACKED_DATASETS.every(dataset => {
      const stamp = Date.parse(snapshot.collectedAt?.[dataset] ?? '');
      return Number.isFinite(stamp) && stamp <= now.getTime() && weekStarting(new Date(stamp)) === week;
    });
  if (complete) return 'current';
  if (!await claim(week)) return 'claimed';
  collectAndPublish();
  return 'published';
}

function run(script: string, args: string[], env: NodeJS.ProcessEnv, timeout: number) {
  const child = spawnSync(process.execPath, ['--experimental-strip-types', `scripts/${script}`, ...args], {
    env, stdio: 'inherit', timeout, killSignal: 'SIGKILL'
  });
  if (child.error || child.status !== 0) throw new Error(`${script} failed (${child.status ?? child.error?.message ?? 'unknown status'}).`);
}

async function main() {
  const { SERPAPI_API_KEY: key, ...storageEnv } = process.env;
  if (storageEnv.SNAPSHOT_ENVIRONMENT !== 'production' || !key?.trim()) throw new Error('The weekly SerpApi refresh requires the production snapshot environment and its configured key.');
  const storage = createSnapshotS3(storageEnv.SNAPSHOT_BUCKET);
  const transfer = (action: 'pull' | 'push') => run('snapshot.ts', [action, 'seo', 'production'], storageEnv, 90_000);
  transfer('pull');
  const snapshot = decodeSnapshot('seo', readFileSync(snapshotFile('seo'), 'utf8'));
  const now = new Date();
  const status = await runWeeklySerpApi(snapshot, now, async week => {
    try {
      await storage.put(`production/seo/serpapi-runs/${week}.json`, JSON.stringify({ startedAt: now.toISOString() }), null);
      return true;
    } catch (error) {
      const cause = error instanceof Error ? error.cause : null;
      if (cause instanceof S3ServiceException && [409, 412].includes(cause.$metadata.httpStatusCode ?? 0)) return false;
      throw error;
    }
  }, () => {
    run('seo-serpapi-refresh.ts', [], process.env, 12 * 60_000);
    transfer('push');
  });
  const message = {
    current: 'A complete SerpApi snapshot already exists for this week. No searches were used.',
    claimed: 'The weekly SerpApi refresh was already attempted. No searches were used.',
    published: 'Weekly SerpApi snapshot published.'
  }[status];
  console.log(message);
}

if (import.meta.main) main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Weekly SerpApi refresh failed.');
  process.exitCode = 1;
});
