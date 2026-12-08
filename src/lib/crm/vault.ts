/* The client vault: a full, restorable copy of the Sera data the Hub holds, written as one gzipped JSON file.
 *
 * Sera stays the system of record. The vault exists so ARR can rebuild its client history if Sera or Supabase is
 * lost: every row of the mirror (crm.sera_records), every raw webhook delivery (public.sera_events) and the last
 * contact export (public.sera_customers). Raw events are the real backup; the mirror can be rebuilt from them. */
import { gunzipSync, gzipSync } from 'node:zlib';

export const VAULT_TABLES = ['crm.sera_records', 'public.sera_events', 'public.sera_customers'] as const;
export type VaultTable = (typeof VAULT_TABLES)[number];

export type VaultRow = Record<string, unknown>;
/** One page of rows after `after`, ordered by a string `_key` the server adds. */
export type FetchPage = (table: VaultTable, after: string, limit: number) => Promise<VaultRow[]>;

export interface VaultDocument {
  version: 1;
  takenAt: string;
  environment: string;
  tables: Record<VaultTable, { count: number; rows: VaultRow[] }>;
}

/** Read every table page by page. Stops on a short page; refuses a page whose keys don't move forward, so a bad
 *  server response can never loop forever or silently drop rows. */
export async function collectVault(fetchPage: FetchPage, takenAt: string, environment: string, pageSize = 1000): Promise<VaultDocument> {
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new Error('Vault page size must be a positive integer.');
  const tables = {} as VaultDocument['tables'];
  for (const table of VAULT_TABLES) {
    const rows: VaultRow[] = [];
    let after = '';
    for (;;) {
      const page = await fetchPage(table, after, pageSize);
      if (!Array.isArray(page)) throw new Error(`The vault page for ${table} is not a list.`);
      for (const row of page) {
        const key = row?._key;
        if (typeof key !== 'string' || key <= after) throw new Error(`The vault page for ${table} is out of order after "${after}".`);
        const { _key, ...rest } = row;
        rows.push(rest);
        after = key;
      }
      if (page.length < pageSize) break;
    }
    tables[table] = { count: rows.length, rows };
  }
  return { version: 1, takenAt, environment, tables };
}

/** S3 key: one file per run, grouped by day. Never overwritten. */
export function vaultKey(environment: string, takenAt: string): string {
  if (!/^[a-z]+$/.test(environment)) throw new Error('Vault environment must be a plain name.');
  const at = new Date(takenAt);
  if (Number.isNaN(at.getTime())) throw new Error('Vault takenAt must be a timestamp.');
  const iso = at.toISOString();
  return `${environment}/crm/vault/${iso.slice(0, 10)}/${iso.replace(/[:.]/g, '-')}.json.gz`;
}

export const encodeVault = (doc: VaultDocument): Buffer => gzipSync(JSON.stringify(doc));

/** Decode and check a vault file, e.g. before a restore. */
export function decodeVault(raw: Buffer): VaultDocument {
  let doc: VaultDocument;
  try {
    doc = JSON.parse(gunzipSync(raw).toString('utf8'));
  } catch {
    throw new Error('The vault file is not gzipped JSON.');
  }
  if (doc?.version !== 1 || typeof doc.takenAt !== 'string') throw new Error('The vault file version is unsupported.');
  for (const table of VAULT_TABLES) {
    const t = doc.tables?.[table];
    if (!t || !Array.isArray(t.rows) || t.rows.length !== t.count) throw new Error(`The vault file's ${table} rows don't match its count.`);
  }
  return doc;
}

export const vaultRowCount = (doc: VaultDocument): number => VAULT_TABLES.reduce((n, t) => n + doc.tables[t].count, 0);

/** Split a vault into restore batches, table by table in vault order, so no single request carries a whole table. */
export function* restoreBatches(doc: VaultDocument, size = 500): Generator<[VaultTable, VaultRow[]]> {
  if (!Number.isInteger(size) || size < 1) throw new Error('Restore batch size must be a positive integer.');
  for (const table of VAULT_TABLES) {
    const rows = doc.tables[table].rows;
    for (let i = 0; i < rows.length; i += size) yield [table, rows.slice(i, i + size)];
  }
}
