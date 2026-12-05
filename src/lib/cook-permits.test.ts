import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCookPermitReader, normalizeCookPin } from './cook-permits.ts';

const pin = '03021234560000';
const dataAsOf = '2026-11-15T00:00:00+00:00';
const release = '20261205T203000000000Z';
const env = { SNAPSHOT_BUCKET: 'fixture', SNAPSHOT_ENVIRONMENT: 'staging' };
const manifest = JSON.stringify({ version: 1, release, dataAsOf, prefixes: ['030'] });

test('normalizes a formatted Cook PIN and preserves meaningful leading zeros', () => {
  assert.equal(normalizeCookPin('03-02-123-456-0000'), pin);
  assert.equal(normalizeCookPin('3021234560000'), pin);
  assert.equal(normalizeCookPin('cook:03021234560000'), null);
});

test('reads only the exact PIN in the staged permit snapshot and classifies published work', async () => {
  const keys: string[] = [];
  const read = createCookPermitReader(env, async (key) => {
    keys.push(key);
    return key.endsWith('current.json') ? manifest : JSON.stringify({
      [pin]: [
        { id: 'hvac', issuedOn: '2025-06-05', number: 'P-2025-71', description: 'Air-conditioning replacement' },
        { id: 'other', issuedOn: '2024-02-06', description: 'Replace water heater' },
        { id: 'unknown', issuedOn: '2021-03-28' }
      ],
      '03021234560001': [{ id: 'neighbor', issuedOn: '2026-01-01', description: 'Furnace' }]
    });
  });
  const history = await read(pin);
  assert.deepEqual(keys, ['staging/permits/cook/current.json', `staging/permits/cook/releases/${release}/030.json`]);
  assert.equal(history?.dataAsOf, dataAsOf);
  assert.deepEqual(history?.permits.map((p) => [p.id, p.kind]), [['hvac', 'hvac'], ['other', 'other'], ['unknown', 'unknown']]);
  assert.equal(history?.permits[0]?.number, 'P-2025-71');
});

test('distinguishes a checked empty parcel from a missing publication or shard', async () => {
  const missing = createCookPermitReader(env, async () => null);
  assert.equal(await missing(pin), null);
  const complete = createCookPermitReader(env, async (key) => key.endsWith('current.json') ? manifest : '{}');
  assert.deepEqual(await complete(pin), { permits: [], dataAsOf });
  const broken = createCookPermitReader(env, async (key) => key.endsWith('current.json') ? manifest : null);
  await assert.rejects(broken(pin), /missing a shard/);
});
