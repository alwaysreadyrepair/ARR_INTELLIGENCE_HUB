/* What must be true of a stage in deploy.json before it may be deployed (checked by scripts/deploy.ts and sst.config.ts). */
export interface StageConfig { domain?: string; cert?: string; vars?: Record<string, string> }

export function deployProblems(config: Record<string, StageConfig | undefined>, name: string): string[] {
  const e = config[name];
  if (!e) return [`deploy.json has no "${name}" stage.`];
  const out: string[] = [];
  const bad = (v: string | undefined) => !v || v.includes('REPLACE');
  if (bad(e.domain)) out.push('Set domain (the Hub hostname).');
  if (bad(e.cert) || !e.cert!.startsWith('arn:aws:acm:')) out.push('Set cert to the ACM certificate ARN for the domain, in the deploy region.');
  for (const k of ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY']) if (bad(e.vars?.[k])) out.push(`Set ${k}.`);
  if (!bad(e.vars?.SUPABASE_PUBLISHABLE_KEY) && !e.vars!.SUPABASE_PUBLISHABLE_KEY!.startsWith('sb_publishable_')) out.push('SUPABASE_PUBLISHABLE_KEY must start with sb_publishable_.');
  if (Object.values(e.vars ?? {}).some((v) => v.startsWith('sb_secret_') || v.startsWith('eyJ'))) out.push('A secret key or token is in vars. Remove and rotate it.');
  if (Object.keys(e.vars ?? {}).some((k) => ['AUTH_MODE', 'HIDE_MOCK', 'SNAPSHOT_BUCKET'].includes(k))) out.push('AUTH_MODE and HIDE_MOCK are for local dev only; SNAPSHOT_BUCKET is set by sst.config.ts.');
  return out;
}
