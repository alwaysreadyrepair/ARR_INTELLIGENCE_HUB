import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getRepositories } from './index.ts';
import { supabaseRepositories } from './supabase.ts';

const env = { DATA_SOURCE: 'supabase', SUPABASE_URL: 'https://arr.example.com', SUPABASE_SECRET_KEY: 'sb_secret_fixture' };

test('coverage rows with missing names still have safe display labels', async (t) => {
  const fields = {
    county: 'cook', township_id: null, homes_indexed: 10, parcels_expected: null,
    last_refreshed_at: null, source_year: null, source: null, missing_sqft: 0,
    missing_year_built: 0, missing_stories: 0, missing_heating_type: 0, tile_col: 0, tile_row: 0
  };
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, '/rest/v1/hub_coverage');
    return Response.json([
      { ...fields, id: 'cook-unknown', kind: 'township', name: null },
      { ...fields, id: '60462', kind: 'zip', name: null },
      { ...fields, id: 'orland', kind: 'township', name: 'Orland Township' }
    ]);
  });
  const areas = await supabaseRepositories(env).coverage.list();
  assert.deepEqual(areas.map(({ name }) => name), ['Unknown township', '60462', 'Orland Township']);
});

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

test('a Cook County property joins only its exact parcel to the private permit snapshot', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, 'arr.example.com');
    if (url.pathname.endsWith('/service_area_zips')) return Response.json([{ zip: '60462', township: 'Orland' }]);
    assert.equal(url.searchParams.get('zip'), 'in.(60462)');
    return Response.json([{
      property_key: 'cook:fixture', parcel_id: '03-02-123-456-0000', county: 'cook', zip: '60462',
      collected_at: '2026-11-01T00:00:00Z', property_addresses: [], residential_characteristics: []
    }]);
  });
  const dataAsOf = '2026-11-15T00:00:00Z';
  const permit = { id: 'cook-test-1', issuedOn: '2026-05-01', description: 'Furnace replacement', kind: 'hvac' as const, source: { source: 'cook-permits' as const, label: 'Cook County Assessor', retrievedAt: dataAsOf } };
  let lookup: string | undefined;
  const repo = supabaseRepositories(env, async (pin: string) => {
    lookup = pin;
    return { permits: [permit], dataAsOf };
  });
  const property = await repo.properties.get('cook:fixture');
  assert.equal(lookup, '03021234560000');
  assert.deepEqual(property?.permits, [permit]);
  assert.equal(property?.lastHvacPermitOn, '2026-05-01');
});

test('a DuPage property uses Naperville only for an exact parcel in the municipality', async (t) => {
  let municipality = 'Naperville';
  let county = 'DuPage';
  const dataAsOf = '2026-12-06T17:00:00Z';
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/service_area_zips')) return Response.json([{ zip: '60540', name: 'Naperville' }]);
    return Response.json([{
      property_key: 'il-dupage:0742100005', parcel_id: '07-42-100-005', county, municipality, zip: '60540',
      collected_at: dataAsOf, property_addresses: [], residential_characteristics: []
    }]);
  });
  let reads = 0;
  let covered = true;
  const repo = supabaseRepositories(env, async () => assert.fail('Cook reader must not handle this parcel'), async (pin: string) => {
    assert.equal(pin, '0742100005');
    reads += 1;
    return { permits: [], dataAsOf, covered, issuedSince: '2021-10-21' };
  });
  const id = 'il-dupage:0742100005';
  assert.deepEqual((await repo.properties.get(id))?.permitHistory, {
    status: 'available', source: 'naperville-permits', dataAsOf, issuedSince: '2021-10-21'
  });
  covered = false;
  assert.deepEqual((await repo.properties.get(id))?.permitHistory, { status: 'outside-coverage' });
  municipality = 'Uninc';
  assert.deepEqual((await repo.properties.get(id))?.permitHistory, { status: 'outside-coverage' });
  municipality = 'Naperville';
  county = 'Will';
  assert.deepEqual((await repo.properties.get(id))?.permitHistory, { status: 'outside-coverage' });
  assert.equal(reads, 2);
});

test('DuPage dispatches the Lombard archive only for incorporated Lombard parcels', async (t) => {
  let municipality = 'Lombard';
  const dataAsOf = '2026-12-06T18:00:00Z';
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/service_area_zips')) return Response.json([{ zip: '60148', name: 'Lombard' }]);
    return Response.json([{
      property_key: 'il-dupage:0610400032', parcel_id: '06-10-400-032', county: 'DuPage', municipality, zip: '60148',
      collected_at: dataAsOf, property_addresses: [], residential_characteristics: []
    }]);
  });
  const notLombard = async () => assert.fail('Another permit publisher handled the Lombard parcel');
  let reads = 0;
  const repo = supabaseRepositories(env, notLombard, notLombard, async (pin: string) => {
    assert.equal(pin, '0610400032');
    reads += 1;
    return { permits: [], dataAsOf, covered: true, issuedSince: '2017-01-02', issuedThrough: '2021-05-28' };
  });
  assert.deepEqual((await repo.properties.get('il-dupage:0610400032'))?.permitHistory, {
    status: 'available', source: 'lombard-permits', dataAsOf, issuedSince: '2017-01-02', issuedThrough: '2021-05-28'
  });
  municipality = 'Uninc';
  assert.deepEqual((await repo.properties.get('il-dupage:0610400032'))?.permitHistory, { status: 'outside-coverage' });
  assert.equal(reads, 1);
});


test('county tabs filter the indexed properties without depending on county letter case', async (t) => {
  const calls = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, '/rest/v1/hub_service_property_snapshot');
    return Response.json([]);
  });
  const repo = supabaseRepositories(env);
  await repo.properties.search({ county: 'dupage', zip: '60540' });
  await repo.properties.search({ county: 'will' });
  assert.equal(calls.mock.callCount(), 2);
  const first = new URL(String(calls.mock.calls[0]?.arguments[0]));
  const second = new URL(String(calls.mock.calls[1]?.arguments[0]));
  assert.equal(first.searchParams.get('county'), 'ilike.dupage');
  assert.equal(first.searchParams.get('zip'), 'eq.60540');
  assert.equal(second.searchParams.get('county'), 'ilike.will');
});

test('an exact Accela pilot property can display its verified permit outside active service ZIPs', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, '/rest/v1/properties');
    assert.equal(url.searchParams.get('property_key'), 'eq.il-dupage:0527403013');
    assert.equal(url.searchParams.get('county'), 'eq.DuPage');
    assert.equal(url.searchParams.get('parcel_id'), 'eq.0527403013');
    assert.equal(url.searchParams.get('zip'), 'eq.60137');
    return Response.json([{
      property_key: 'il-dupage:0527403013', parcel_id: '0527403013', county: 'DuPage', zip: '60137',
      municipality: 'Uninc', collected_at: '2026-12-06T21:30:00Z',
      property_addresses: [{ address_line: '23W113 SUMMERHILL PL', city: 'Glen Ellyn', zip: '60137', is_primary: true }],
      residential_characteristics: []
    }]);
  });
  const property = await getRepositories(env).properties.get('il-dupage:0527403013');
  assert.equal(property?.permitHistory?.status, 'available');
  assert.equal(property?.permits.length, 1);
  assert.equal(property?.permits[0]?.number, 'RES-RRR-26-004729');
  assert.equal(property?.permits[0]?.issuedOn, '2026-12-04');
  assert.equal(property?.permits[0]?.source.source, 'dupage-accela-permits');
  assert.equal(property?.lastHvacPermitOn, null);
  assert.equal(fetch.mock.callCount(), 1);
});

test('client search posts its filters to the clients RPC and a malformed id never reaches the database', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, '/rest/v1/rpc/hub_clients_search');
    assert.deepEqual(JSON.parse(String(init?.body)), {
      p_q: 'cust_ab', p_membership: 'active', p_flag: 'openQuote', p_sort: 'paid', p_dir: 'desc', p_page: 2, p_page_size: 25, p_tag: null
    });
    return Response.json({ items: [{ id: 'cust_abcdefgh12', paidTotal: '120.50', openQuoteValue: 0 }], total: 26, page: 2, pageSize: 25 });
  });
  const repos = supabaseRepositories(env);
  const page = await repos.clients.search({ q: ' cust_ab ', membership: 'active', flag: 'openQuote', sort: 'paid', page: 2, pageSize: 25 });
  assert.equal(page.total, 26);
  assert.equal(page.items[0]!.paidTotal, 120.5);
  assert.equal(await repos.clients.get("cust_x' or 1=1"), null);
  assert.equal(fetch.mock.callCount(), 1);
});
