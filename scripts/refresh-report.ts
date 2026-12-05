import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

type Kind = 'seo' | 'traffic';
type Environment = 'staging' | 'production';
type Run = (script: string, ...args: string[]) => number;

export function publishRefresh(
  kind: Kind,
  environment: Environment,
  maxUsd: string,
  run: Run,
  read: () => Buffer
): number {
  const pull = run('snapshot.ts', 'pull', kind, environment);
  if (pull !== 0) return pull;
  const previous = read();
  const refreshArgs = kind === 'seo' ? [`--max-usd=${maxUsd}`] : [];
  const refresh = run(`${kind}-refresh.ts`, ...refreshArgs);
  if (previous.equals(read())) return refresh;
  const push = run('snapshot.ts', 'push', kind, environment);
  return push || refresh;
}

if (import.meta.main) {
  const [kind, ...rest] = process.argv.slice(2);
  const environment = process.env.SNAPSHOT_ENVIRONMENT;
  if ((kind !== 'seo' && kind !== 'traffic') || rest.length || (environment !== 'staging' && environment !== 'production')) {
    console.error('Usage: SNAPSHOT_ENVIRONMENT=staging|production npm run refresh:publish -- seo|traffic');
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
      process.exitCode = publishRefresh(kind, environment, process.env.SEO_MAX_USD || '0', run,
        () => readFileSync(`.${kind}/snapshot.json`));
      if (process.exitCode) console.error(`Report refresh failed: ${kind} (${process.exitCode}).`);
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
    }
  }
}
