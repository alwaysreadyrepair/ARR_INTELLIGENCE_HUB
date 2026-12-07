import assert from 'node:assert/strict';
import test from 'node:test';
import { collectCrux, collectLighthouse } from './performance.ts';

const apiKey = 'test-key';
const target = 'https://www.alwaysreadyrepair.com/';
const period = {
  firstDate: { year: 2026, month: 11, day: 8 },
  lastDate: { year: 2026, month: 12, day: 5 }
};

const lighthouse = (score = 0.65) => Response.json({
  lighthouseResult: {
    finalDisplayedUrl: target,
    categories: { performance: { score } },
    audits: {
      'largest-contentful-paint': { numericValue: 2130 },
      'cumulative-layout-shift': { numericValue: 0 },
      'total-blocking-time': { numericValue: 180 }
    }
  }
});

test('requests Lighthouse by device and keeps real-user P75 metrics separate', async () => {
  const mock: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get('key'), apiKey);
    assert.equal(init?.redirect, 'error');
    if (url.hostname === 'pagespeedonline.googleapis.com') {
      assert.equal(url.searchParams.get('url'), target);
      assert.equal(url.searchParams.get('category'), 'performance');
      return lighthouse(url.searchParams.get('strategy') === 'mobile' ? 0.65 : 0.92);
    }
    const options = JSON.parse(String(init?.body));
    assert.equal(options.origin, 'https://www.alwaysreadyrepair.com');
    if (options.formFactor === 'DESKTOP') {
      return Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 });
    }
    return Response.json({ record: { key: { origin: options.origin }, collectionPeriod: period, metrics: {
      largest_contentful_paint: { percentiles: { p75: 2286 } },
      interaction_to_next_paint: { percentiles: { p75: 150 } },
      cumulative_layout_shift: { percentiles: { p75: '0.06' } }
    } } });
  };
  const [audits, crux] = await Promise.all([collectLighthouse(apiKey, mock, [target]), collectCrux(apiKey, mock)]);
  assert.deepEqual(audits.map((row) => [row.device, row.score]), [['mobile', 65], ['desktop', 92]]);
  assert.equal(audits[0]?.cls, 0);
  assert.equal(crux[0]?.metrics?.inpMs, 150);
  assert.equal(crux[0]?.metrics?.cls, 0.06);
  assert.equal(crux[0]?.metrics?.lastDate, '2026-12-05');
  assert.equal(crux[2]?.device, 'desktop');
  assert.equal(crux[2]?.metrics, null);
});

test('fails closed on quota and credential errors without including the key', async () => {
  const mock: typeof fetch = async (input) => new URL(String(input)).hostname === 'pagespeedonline.googleapis.com'
    ? lighthouse()
    : Response.json({ error: { message: apiKey } }, { status: 403 });
  await assert.rejects(collectCrux(apiKey, mock), (error: Error) =>
    error.message.includes('HTTP 403') && !error.message.includes(apiKey));
});

test('refuses audit results from a different host', async () => {
  const mock: typeof fetch = async (input) => new URL(String(input)).hostname === 'pagespeedonline.googleapis.com'
    ? Response.json({ lighthouseResult: { finalDisplayedUrl: 'https://example.org/', categories: { performance: { score: 0.8 } } } })
    : Response.json({ error: { status: 'NOT_FOUND' } }, { status: 404 });
  await assert.rejects(collectLighthouse(apiKey, mock, [target]), /different page/i);
});

test('keeps a valid Lighthouse result when another device audit fails', async () => {
  const mock: typeof fetch = async (input) => new URL(String(input)).searchParams.get('strategy') === 'mobile'
    ? lighthouse()
    : Response.json({ error: { status: 'DEADLINE_EXCEEDED' } }, { status: 504 });
  const audits = await collectLighthouse(apiKey, mock, [target]);
  assert.deepEqual(audits.map((row) => [row.device, row.score]), [['mobile', 65]]);
});
