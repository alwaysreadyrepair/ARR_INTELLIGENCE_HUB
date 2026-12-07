import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFreePlan, mapsRows, organicRows, overviewAnswer, readSerpApiQuota, serpApiQuotaChange } from './serpapi.ts';

test('free account guard reserves the entire batch before collecting', () => {
  const account = { account_status: 'Active', plan_id: 'free', plan_monthly_price: 0, plan_searches_left: 250, this_hour_searches: 3, last_hour_searches: 0, account_rate_limit_per_hour: 250 };
  assert.doesNotThrow(() => checkFreePlan(account, 46));
  assert.throws(() => checkFreePlan({ ...account, this_hour_searches: 5 }, 46), /hourly/);
  assert.throws(() => checkFreePlan({ ...account, plan_searches_left: 45 }, 46), /monthly/);
  assert.throws(() => checkFreePlan({ ...account, plan_id: 'starter' }, 46), /Free/);
});

test('SerpApi quota logging includes only billing-cycle metadata and counters', () => {
  const account = {
    api_key: 'test-secret', plan_renewal_date: '2027-01-07',
    plan_searches_left: 204, this_month_usage: 46
  };
  assert.deepEqual(readSerpApiQuota(account), { renewalDate: '2027-01-07', remaining: 204, used: 46 });
  assert.deepEqual(readSerpApiQuota({ plan_searches_left: -1 }), { renewalDate: null, remaining: null, used: null });
});

test('SerpApi quota change requires consistent readings in the same billing period', () => {
  const before = { renewalDate: '2027-01-07', remaining: 204, used: 46 };
  const after = { renewalDate: '2027-01-07', remaining: 167, used: 83 };
  assert.equal(serpApiQuotaChange(before, after), 37);
  assert.equal(serpApiQuotaChange(before, before), 0);
  assert.equal(serpApiQuotaChange(before, { ...after, renewalDate: '2027-02-07' }), null);
  assert.equal(serpApiQuotaChange(before, { ...after, remaining: 168 }), null);
  assert.equal(serpApiQuotaChange(before, { ...after, used: null }), null);
  assert.equal(serpApiQuotaChange(after, before), null);
});

test('organic parsing preserves engine positions and rejects a broken result page', () => {
  const organic_results = [
    { position: 1, link: 'https://other.example/' },
    { position: 2, link: 'https://www.alwaysreadyrepair.com/service-areas/orland-park' }
  ];
  const result = organicRows({ organic_results }, 'alwaysreadyrepair.com');
  assert.equal(result.position, 2);
  assert.deepEqual(result.topCompetitor, { domain: 'other.example', position: 1 });
  assert.throws(() => organicRows({ organic_results: [organic_results[1]!] }, 'alwaysreadyrepair.com'), /organic/);
});

test('maps parsing requires a full first page and keeps the highest ARR listing', () => {
  const local_results = Array.from({ length: 20 }, (_, index) => ({ position: index + 1, title: `Business ${index + 1}`, rating: 4.9, reviews: 200, website: 'https://other.example/' }));
  local_results[3]!.website = 'https://www.alwaysreadyrepair.com/';
  local_results[5]!.website = 'https://www.alwaysreadyrepair.com/service-areas/orland-park';
  assert.equal(mapsRows({ local_results }, 'alwaysreadyrepair.com').position, 4);
  assert.throws(() => mapsRows({ local_results: local_results.slice(0, 19) }, 'alwaysreadyrepair.com'), /Maps/);
});

test('AI Overview collects nested answer text and uses safe citation URLs', () => {
  const overview = { text_blocks: [{ snippet: 'Answer summary.' }, { list: [{ snippet: 'More detail.' }] }], references: [{ link: 'https://alwaysreadyrepair.com/instant-pricing?utm_source=google', title: 'ARR price book' }] };
  assert.deepEqual(overviewAnswer(overview), {
    text: 'Answer summary.\nMore detail.',
    citations: [{ url: 'https://alwaysreadyrepair.com/instant-pricing', domain: 'alwaysreadyrepair.com', title: 'ARR price book' }]
  });
  assert.throws(() => overviewAnswer({ page_token: 'pending-token' }), /text/);
});
