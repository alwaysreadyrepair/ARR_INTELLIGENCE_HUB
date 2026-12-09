/* Load a Sera CustomerContactReport export (CSV) into public.sera_customers, replacing the previous export.
 *
 *   npm run crm:contacts -- --file "CustomerContactReport-2026-11-11.csv" --dry-run   # parse and count only
 *   npm run crm:contacts -- --file "CustomerContactReport-2026-11-11.csv"
 *
 * Needs SUPABASE_URL and SUPABASE_SECRET_KEY (server key). Rows are staged in batches, then swapped in with one
 * transaction (crm_contacts_publish). Addresses are matched to county homes by the nightly crm-match-export-locations
 * job; run `select crm.match_export_locations();` in Supabase to match right away. Prints counts only, never names
 * or contact details. */
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { contactRows, parseCsv } from '../src/lib/crm/contacts.ts';

async function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--file');
  const file = i >= 0 ? args[i + 1] : undefined;
  if (!file) throw new Error('Usage: npm run crm:contacts -- --file <CustomerContactReport.csv> [--dry-run]');
  const dryRun = args.includes('--dry-run');

  const source = basename(file);
  const rows = contactRows(parseCsv(await readFile(file, 'utf8')), source, new Date().toISOString());
  const customers = new Set(rows.map((r) => r.sera_customer_id)).size;
  const withZip = rows.filter((r) => r.zip).length;
  console.log(`${source}: ${rows.length} locations for ${customers} customers, ${withZip} with a ZIP.`);
  if (dryRun) return;

  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) throw new Error('Loading contacts needs SUPABASE_URL and SUPABASE_SECRET_KEY.');
  const db = createClient(url, key, { auth: { persistSession: false } });
  const call = async <T>(fn: string, params?: Record<string, unknown>) => {
    const { data, error } = await db.rpc(fn, params);
    if (error) throw new Error(`${fn} failed: ${error.message}`);
    return data as T;
  };

  await call('crm_contacts_stage_reset');
  let staged = 0;
  for (let at = 0; at < rows.length; at += 1000) staged += await call<number>('crm_contacts_stage', { p_rows: rows.slice(at, at + 1000) });
  if (staged !== rows.length) throw new Error(`Staged ${staged} of ${rows.length} rows; nothing was replaced.`);
  const result = await call<{ rows: number; customers: number }>('crm_contacts_publish', { p_source: source, p_expected: rows.length });
  console.log(`Loaded ${result.rows} rows for ${result.customers} customers. Addresses match to county homes at 09:30 UTC, or now with: select crm.match_export_locations();`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
