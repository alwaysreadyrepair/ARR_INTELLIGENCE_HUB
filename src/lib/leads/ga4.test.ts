import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGa4LeadSender } from './ga4.ts';

const config = {
  HUB_ORIGIN: 'https://hub.example.test',
  GA4_LEAD_MEASUREMENT_ID: 'G-D7BHECJZV8',
  GA4_LEAD_API_SECRET: 'fixture-api-secret'
};

test('the GA4 transport sends exactly one anonymous lead event per invocation', async () => {
  const calls: unknown[] = [];
  const send = createGa4LeadSender(config, async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin + url.pathname, 'https://www.google-analytics.com/mp/collect');
    assert.equal(url.searchParams.get('measurement_id'), 'G-D7BHECJZV8');
    assert.equal(url.searchParams.get('api_secret'), 'fixture-api-secret');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    calls.push(JSON.parse(String(init?.body)));
    return new Response(null, { status: 204 });
  });
  assert.ok(send);
  await send();
  assert.equal(calls.length, 1);
  const [body] = calls;
  assert.ok(body && typeof body === 'object' && 'client_id' in body && typeof body.client_id === 'string');
  const { client_id, ...payload } = body;
  assert.match(client_id, /^\d+\.\d+$/);
  assert.deepEqual(payload, {
    consent: { ad_user_data: 'DENIED', ad_personalization: 'DENIED' },
    events: [{ name: 'generate_lead', params: { lead_origin: 'arr_hub', page_location: 'https://hub.example.test/leads' } }]
  });
});

test('the GA4 sender stays disabled without both credentials and fails on non-success HTTP', async () => {
  assert.equal(createGa4LeadSender({}), undefined);
  assert.throws(() => createGa4LeadSender({ ...config, GA4_LEAD_API_SECRET: '' }), /configure/i);
  const send = createGa4LeadSender(config, async () => new Response(null, { status: 503 }));
  assert.ok(send);
  await assert.rejects(send(), /503/);
});
