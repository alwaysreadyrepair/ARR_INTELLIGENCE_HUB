import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isSnapshotKind, snapshotFile, type SnapshotEnvironment, type SnapshotKind } from '../src/lib/snapshots.ts';

type Run = (script: string, ...args: string[]) => number;

export function publishRefresh(
  kind: SnapshotKind,
  environment: SnapshotEnvironment,
  maxUsd: string,
  run: Run,
  read: () => Buffer,
  firstRun = false,
  trackerArgs: string[] = []
): number {
  const transferArgs = firstRun ? [kind, environment, '--first-run'] : [kind, environment];
  const pull = run('snapshot.ts', 'pull', ...transferArgs);
  if (pull !== 0) return pull;
  const previous = read();
  const refreshArgs = kind === 'seo' ? [`--max-usd=${maxUsd}`] : kind === 'aeo' ? trackerArgs : [];
  const refresh = run(`${kind}-refresh.ts`, ...refreshArgs);
  if (kind === 'aeo' && refresh !== 0) return refresh;
  if (previous.equals(read())) return refresh;
  const push = run('snapshot.ts', 'push', ...transferArgs);
  return push || refresh;
}

if (import.meta.main) {
  const [kind, ...flags] = process.argv.slice(2);
  const firstRun = flags.includes('--first-run');
  const trackerArgs = flags.filter((flag) => flag !== '--first-run');
  const environment = process.env.SNAPSHOT_ENVIRONMENT;
  if (!isSnapshotKind(kind) || (kind !== 'aeo' && (trackerArgs.length > 0 || flags.length > 1)) || (environment !== 'staging' && environment !== 'production')) {
    console.error('Usage: SNAPSHOT_ENVIRONMENT=staging|production npm run refresh:publish -- seo|traffic|analytics|aeo [--first-run] [AEO collector options]');
    process.exitCode = 1;
  } else {
    const deadline = Date.now() + 60 * 60 * 1000;
    const run: Run = (script, ...args) => {
      const timeout = deadline - Date.now();
      if (timeout <= 0) return 124;
      const child = spawnSync(process.execPath, ['--experimental-strip-types', `scripts/${script}`, ...args], {
        stdio: 'inherit',
        timeout,
        killSignal: 'SIGKILL'
      });
      if (child.error) console.error(`${script}: ${child.error.message}`);
      return child.status ?? 1;
    };
    try {
      const file = snapshotFile(kind);
      process.exitCode = publishRefresh(kind, environment, process.env.SEO_MAX_USD || '0', run,
        () => firstRun && !existsSync(file) ? Buffer.alloc(0) : readFileSync(file), firstRun, trackerArgs);
      if (process.exitCode) console.error(`Report refresh failed: ${kind} (${process.exitCode}).`);
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
    }
  }
}
