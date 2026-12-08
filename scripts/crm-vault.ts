/* Write the client vault: every Sera row the Hub holds, gzipped, to versioned S3 (or a local file with --out).
 *
 *   npm run crm:vault                       # S3: <SNAPSHOT_ENVIRONMENT>/crm/vault/<day>/<time>.json.gz
 *   npm run crm:vault -- --out vault.json.gz
 *
 * Needs SUPABASE_URL and SUPABASE_SECRET_KEY (server key; the export RPC is closed to every other role). S3 mode
 * also needs SNAPSHOT_BUCKET and SNAPSHOT_ENVIRONMENT. Read-only toward Sera and the mirror; it only records the run. */
import { writeFile } from 'node:fs/promises';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createClient } from '@supabase/supabase-js';
import { collectVault, decodeVault, encodeVault, vaultKey, vaultRowCount, type FetchPage, type VaultRow } from '../src/lib/crm/vault.ts';
import { snapshotEnvironment } from '../src/lib/snapshots.ts';

async function main() {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf('--out');
  const out = outIndex >= 0 ? args[outIndex + 1] : undefined;
  if (outIndex >= 0 && !out) throw new Error('Usage: npm run crm:vault [-- --out <file.json.gz>]');

  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) throw new Error('The client vault needs SUPABASE_URL and SUPABASE_SECRET_KEY.');
  const environment = out ? (process.env.SNAPSHOT_ENVIRONMENT ?? 'local') : snapshotEnvironment(process.env.SNAPSHOT_ENVIRONMENT ?? '');
  const bucket = process.env.SNAPSHOT_BUCKET?.trim();
  if (!out && !bucket) throw new Error('Set SNAPSHOT_BUCKET, or pass --out to write a local file.');

  const db = createClient(url, key, { auth: { persistSession: false } });
  const fetchPage: FetchPage = async (table, after, limit) => {
    const { data, error } = await db.rpc('crm_vault_page', { p_table: table, p_after: after, p_limit: limit });
    if (error) throw new Error(`Could not read ${table}: ${error.message}`);
    return data as VaultRow[];
  };

  const started = new Date().toISOString();
  const doc = await collectVault(fetchPage, started, environment, 2000);
  const body = encodeVault(doc);
  decodeVault(body); // never store a file we can't read back
  const rows = vaultRowCount(doc);
  const counts = Object.entries(doc.tables).map(([t, v]) => `${t}=${v.count}`).join(' ');

  let where: string;
  if (out) {
    await writeFile(out, body);
    where = out;
  } else {
    const Key = vaultKey(environment, started);
    await new S3Client({ maxAttempts: 2 }).send(new PutObjectCommand({
      Bucket: bucket, Key, Body: body, ContentType: 'application/json', ContentEncoding: 'gzip', IfNoneMatch: '*'
    }), { abortSignal: AbortSignal.timeout(120_000) });
    where = `s3://${bucket}/${Key}`;
  }

  const { error } = await db.rpc('crm_record_vault_run', { p_started: started, p_rows: rows, p_note: `${where} ${body.length} bytes ${counts}` });
  if (error) console.warn(`The vault was written but the run was not recorded: ${error.message}`);
  console.log(`Client vault: ${rows} rows (${counts}), ${body.length} bytes → ${where}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
