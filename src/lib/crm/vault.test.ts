import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectVault, HUB_TABLES, decodeVault, encodeVault, vaultKey, vaultRowCount, type FetchPage, type VaultTable } from './vault.ts';

const rows = (table: VaultTable, n: number) =>
  Array.from({ length: n }, (_, i) => ({ _key: `${table}:${String(i).padStart(4, '0')}`, id: i }));

function server(data: Partial<Record<VaultTable, { _key: string }[]>>): FetchPage {
  return async (table, after, limit) => (data[table] ?? []).filter((r) => r._key > after).slice(0, limit);
}

test('vault: reads every table across pages, strips keys, and round-trips through gzip', async () => {
  const fetch = server({ 'crm.sera_records': rows('crm.sera_records', 5), 'public.sera_events': rows('public.sera_events', 2) });
  const doc = await collectVault(fetch, '2026-12-07T20:00:00.000Z', 'production', 2);
  assert.equal(doc.tables['crm.sera_records'].count, 5);
  assert.deepEqual(doc.tables['crm.sera_records'].rows.map((r) => r.id), [0, 1, 2, 3, 4]);
  assert.equal(doc.tables['public.sera_customers'].count, 0);
  assert.ok(doc.tables['public.sera_events'].rows.every((r) => !('_key' in r)));
  assert.equal(doc.version, 2);
  assert.equal(vaultRowCount(doc), 7);
  assert.deepEqual(decodeVault(encodeVault(doc)), doc);
});

test('vault: refuses pages that do not move forward', async () => {
  const stuck: FetchPage = async () => [{ _key: 'a' }, { _key: 'a' }];
  await assert.rejects(collectVault(stuck, '2026-12-07T20:00:00Z', 'staging', 2), /out of order/);
});

test('vault: keys are per run, by day, and a tampered file is rejected', () => {
  assert.equal(vaultKey('production', '2026-12-07T20:00:00Z'), 'production/crm/vault/2026-12-07/2026-12-07T20-00-00-000Z.json.gz');
  assert.throws(() => vaultKey('../x', '2026-12-07T20:00:00Z'), /plain name/);
  const doc = { version: 1, takenAt: 'x', environment: 'staging', tables: { 'crm.sera_records': { count: 2, rows: [{}] }, 'public.sera_events': { count: 0, rows: [] }, 'public.sera_customers': { count: 0, rows: [] } } };
  assert.throws(() => decodeVault(encodeVault(doc as never)), /don't match its count/);
  assert.throws(() => decodeVault(Buffer.from('nope')), /not gzipped JSON/);
});

test('restore batches cover every row once, in vault table order', async () => {
  const { restoreBatches } = await import('./vault.ts');
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ i }));
  const empty = { count: 0, rows: [] };
  const doc = { version: 2 as const, takenAt: '2026-12-08T00:00:00Z', environment: 'staging', tables: {
    'crm.sera_records': { count: 5, rows: rows(5) }, 'public.sera_events': empty, 'public.sera_customers': { count: 2, rows: rows(2) },
    'crm.hub_notes': { count: 1, rows: rows(1) }, 'crm.hub_tags': empty, 'crm.hub_segments': empty, 'crm.hub_activity': empty
  } };
  const batches = [...restoreBatches(doc, 2)];
  assert.deepEqual(batches.map(([t, r]) => `${t}:${r.length}`), ['crm.sera_records:2', 'crm.sera_records:2', 'crm.sera_records:1', 'public.sera_customers:2', 'crm.hub_notes:1']);
  assert.throws(() => [...restoreBatches(doc, 0)]);
});

test('vault: carries the Hub layer, and a version 1 file decodes with empty Hub tables', async () => {
  const fetch = server({ 'crm.hub_notes': rows('crm.hub_notes', 3), 'crm.hub_tags': rows('crm.hub_tags', 2), 'crm.hub_activity': rows('crm.hub_activity', 5) });
  const doc = await collectVault(fetch, '2026-12-09T08:00:00.000Z', 'production', 2);
  assert.deepEqual(HUB_TABLES.map((t) => doc.tables[t].count), [3, 2, 0, 5]);
  assert.deepEqual(decodeVault(encodeVault(doc)).tables['crm.hub_notes'].rows.map((r) => r.id), [0, 1, 2]);

  const v1 = { version: 1, takenAt: '2026-12-08T16:28:38Z', environment: 'production', tables: {
    'crm.sera_records': { count: 1, rows: [{ id: 'a' }] }, 'public.sera_events': { count: 0, rows: [] }, 'public.sera_customers': { count: 0, rows: [] }
  } };
  const old = decodeVault(encodeVault(v1 as never));
  assert.equal(vaultRowCount(old), 1);
  assert.ok(HUB_TABLES.every((t) => old.tables[t].count === 0));
  const v2missing = { ...v1, version: 2 };
  assert.throws(() => decodeVault(encodeVault(v2missing as never)), /crm.hub_notes/);
});
