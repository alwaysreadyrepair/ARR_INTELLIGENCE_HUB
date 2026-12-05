import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getRepositories } from './index.ts';

const env = { DATA_SOURCE: 'supabase', SUPABASE_URL: 'https://arr.example.com', SUPABASE_SECRET_KEY: 'sb_secret_fixture' };

test('live property search reads the existing service-area snapshot and its exact count', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, '/rest/v1/hub_service_property_snapshot');
    assert.equal(url.searchParams.get('or'), '(parcel_id.ilike.*14320 Ravinia*,address_line.ilike.*14320 Ravinia*)');
    assert.equal(url.searchParams.get('county'), 'eq.cook');
    assert.equal(url.searchParams.get('offset'), '25');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('apikey'), 'sb_secret_fixture');
    assert.equal(headers.get('authorization'), null);
    assert.equal(headers.get('prefer'), 'count=exact');
    return Response.json([{
      property_key: 'cook:123', parcel_id: '123', county: 'cook', address_line: '14320 Ravinia',
      zip: '60462', year_built: 1981, sqft: 1425, heating_raw: 'Gas', fact_updated_at: '2026-11-05T00:00:00Z'
    }], { headers: { 'Content-Range': '25-25/154833' } });
  });
  const page = await getRepositories(env).properties.search({ q: '14320 Ravinia', source: 'cook-assessor', page: 2 });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(page.total, 154833);
  assert.equal(page.items[0]?.id, 'cook:123');
  assert.equal(page.items[0]?.heatingType, 'forced-air-gas');
});

test('live property detail checks the active service ZIPs before querying property data', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, '/rest/v1/service_area_zips');
    assert.equal(url.searchParams.get('active'), 'eq.true');
    return Response.json([]);
  });
  assert.equal(await getRepositories(env).properties.get('cook:123'), null);
  assert.equal(fetch.mock.callCount(), 1);
});
