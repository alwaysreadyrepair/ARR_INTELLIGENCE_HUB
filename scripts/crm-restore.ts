/* Restore a client vault file into the private crm_restore schema, then check every row arrived.
 *
 *   npm run crm:restore -- --file vault.json.gz
 *   npm run crm:restore -- --key staging/crm/vault/2026-12-08/<time>.json.gz      # reads SNAPSHOT_BUCKET
 *
 * Never touches the live tables: rows land in crm_restore.* (see infra/supabase/crm-vault-restore.sql), where they
 * can be inspected and copied back by hand. Needs SUPABASE_URL and SUPABASE_SECRET_KEY. Exits non-zero when a table's
 * restored row count differs from the count recorded in the file. */
import { readFile } from 'node:fs/promises';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createClient } from '@supabase/supabase-js';
import { decodeVault, restoreBatches, VAULT_TABLES } from '../src/lib/crm/vault.ts';

async function main() {
  const args = process.argv.slice(2);
  const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const file = arg('--file');
  const key = arg('--key');
  if (!file === !key) throw new Error('Usage: npm run crm:restore -- --file <vault.json.gz> | --key <s3 key>');

  const url = process.env.SUPABASE_URL?.trim();
  const secret = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !secret) throw new Error('A restore needs SUPABASE_URL and SUPABASE_SECRET_KEY.');

  let raw: Buffer;
  if (file) raw = await readFile(file);
  else {
    const bucket = process.env.SNAPSHOT_BUCKET?.trim();
    if (!bucket) throw new Error('Set SNAPSHOT_BUCKET to restore from S3.');
    const res = await new S3Client({ maxAttempts: 2 }).send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    raw = Buffer.from(await res.Body!.transformToByteArray());
  }
  const doc = decodeVault(raw);

  const db = createClient(url, secret, { auth: { persistSession: false } });
  const call = async <T>(fn: string, params?: Record<string, unknown>) => {
    const { data, error } = await db.rpc(fn, params);
    if (error) throw new Error(`${fn} failed: ${error.message}`);
    return data as T;
  };

  await call('crm_vault_restore_reset');
  for (const [table, rows] of restoreBatches(doc, 500)) {
    await call<number>('crm_vault_restore', { p_table: table, p_rows: rows });
  }
  const check = await call<Record<string, { rows: number; md5: string }>>('crm_vault_restore_check');
  const bad = VAULT_TABLES.filter((t) => check[t]?.rows !== doc.tables[t].count);
  for (const t of VAULT_TABLES) console.log(`${t}: ${check[t]?.rows ?? 0} of ${doc.tables[t].count} rows restored (md5 ${check[t]?.md5})`);
  if (bad.length) throw new Error(`Restore incomplete for ${bad.join(', ')}.`);
  console.log(`Restored the vault taken ${doc.takenAt} into crm_restore.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
