import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectAnalytics, type AnalyticsConfig } from './ga4.ts';

const now = new Date('2026-12-06T02:00:00Z');
const config: AnalyticsConfig = {
  propertyId: '1234', streamId: '789', timeZone: 'America/Chicago',
  lead: { event: 'generate_lead', from: '2026-10-01' },
  leadKeyEventFrom: '2026-10-01',
  call: { event: 'click_to_call', from: '2026-10-02' }
};

const row = (dimensions: string[], metrics: string[]) => ({
  dimensionValues: dimensions.map((value) => ({ value })),
  metricValues: metrics.map((value) => ({ value }))
});

const headers = (names: string[]) => names.map((name) => ({ name }));

test('a confirmed contact lead keeps the session landing page and channel and call clicks remain distinct', async () => {
  const request: typeof fetch = async (url, init) => {
    assert.match(String(url), /^https:\/\/analyticsdata.googleapis.com\/v1beta\/properties\/1234/);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-token');
    if (String(url).endsWith('/metadata')) {
      return Response.json({ metrics: [{ apiName: 'sessionKeyEventRate:generate_lead' }] });
    }
    const report = JSON.parse(String(init?.body));
    assert.match(JSON.stringify(report.dimensionFilter), /"fieldName":"streamId".+"value":"789"/);
    const dates = report.dateRanges[0];
    const dimensions = report.dimensions?.map(({ name }: { name: string }) => name);
    const metrics = report.metrics.map(({ name }: { name: string }) => name);
    const metadata = { timeZone: 'America/Chicago' };
    const metricHeaders = headers(metrics);
    if (metrics.includes('sessions')) {
      assert.deepEqual(metrics, ['sessions', 'engagedSessions', 'sessionKeyEventRate:generate_lead']);
      return Response.json({ rows: [row([], dates.endDate === '2026-12-02' ? ['92', '50', '0.010869565'] : ['81', '49', '0'])], metadata, metricHeaders });
    }
    assert.deepEqual(metrics, ['eventCount']);
    const filter = JSON.stringify(report.dimensionFilter);
    if (filter.includes('generate_lead')) {
      assert.deepEqual(report.dimensionFilter.andGroup.expressions.at(-1), {
        filter: { fieldName: 'hostName', inListFilter: { values: ['alwaysreadyrepair.com', 'www.alwaysreadyrepair.com'], caseSensitive: false } }
      });
    }
    if (dimensions?.length) {
      assert.deepEqual(dimensions, ['landingPage', 'sessionDefaultChannelGroup']);
      assert.match(filter, /generate_lead/);
      return Response.json({ rows: [row(['/furnace-repair', 'Organic Search'], ['1'])], rowCount: 1, metadata, metricHeaders });
    }
    return Response.json({ rows: [row([], [filter.includes('click_to_call') ? '3' : '1'])], metadata, metricHeaders });
  };

  const snapshot = await collectAnalytics(config, 'fixture-token', request, now);
  assert.deepEqual(snapshot.current.period, { start: '2026-11-03', end: '2026-12-02' });
  assert.equal(snapshot.current.sessions, 92);
  assert.equal(snapshot.previous.sessions, 81);
  assert.equal(snapshot.current.leads?.count, 1);
  assert.equal(snapshot.current.leads?.sessionRate, 0.010869565);
  assert.equal(snapshot.current.calls?.count, 3);
  assert.deepEqual(snapshot.attribution, [{ landingPage: '/furnace-repair', channel: 'Organic Search', leads: 1 }]);
});

test('unconfigured confirmation and phone clicks leave measurement unavailable', async () => {
  const snapshot = await collectAnalytics({ ...config, lead: undefined, call: undefined }, 'fixture-token', async (url, init) => {
    assert.match(String(url), /:runReport$/);
    assert.doesNotMatch(String(init?.body), /eventCount|sessionKeyEventRate/);
    return Response.json({ rows: [row([], ['5', '2'])], metricHeaders: headers(['sessions', 'engagedSessions']), metadata: { timeZone: 'America/Chicago' } });
  }, now);
  assert.equal(snapshot.current.sessions, 5);
  assert.equal(snapshot.current.leads, null);
  assert.equal(snapshot.current.calls, null);
  assert.deepEqual(snapshot.attribution, []);
});

test('an incomplete lead window omits its session rate and drops unsafe landing pages', async () => {
  const snapshot = await collectAnalytics({ ...config, lead: { event: 'generate_lead', from: '2026-11-20' }, call: undefined }, 'fixture-token', async (url, init) => {
    assert.doesNotMatch(String(url), /\/metadata$/);
    const report = JSON.parse(String(init?.body));
    const metadata = { timeZone: 'America/Chicago' };
    const metricHeaders = report.metrics;
    if (report.metrics[0].name === 'sessions') {
      assert.doesNotMatch(String(init?.body), /sessionKeyEventRate/);
      return Response.json({ rows: [row([], ['10', '5'])], metadata, metricHeaders });
    }
    assert.equal(report.dateRanges[0].startDate, '2026-11-20');
    const rows = report.dimensions?.length ? [
      row(['/contact?token=secret', 'Organic Search'], ['1']),
      row(['/contact', 'Organic Search'], ['1'])
    ] : [row([], ['2'])];
    return Response.json({ rows, metadata, metricHeaders });
  }, now);
  assert.equal(snapshot.current.leads?.sessionRate, null);
  assert.equal(snapshot.current.leads?.period.start, '2026-11-20');
  assert.equal(snapshot.previous.leads, null);
  assert.equal(snapshot.attribution.length, 1);
  assert.equal(snapshot.attribution[0]?.landingPage, '/contact');
  assert.equal(snapshot.attributionLimited, true);
});

test('a provider error aborts collection without treating it as zero activity', async () => {
  await assert.rejects(collectAnalytics(config, 'fixture-token', async () => Response.json({}, { status: 403 }), now), /GA4.*403/);
});

test('a stream with an empty current report cannot publish a fresh zero snapshot', async () => {
  const trafficOnly = { ...config, lead: undefined, call: undefined };
  await assert.rejects(collectAnalytics(trafficOnly, 'fixture-token', async () => Response.json({
    metricHeaders: headers(['sessions', 'engagedSessions']), rowCount: 0
  }), now), /no current traffic row/);
});

test('missing previous-period data does not become zero sessions', async () => {
  const trafficOnly = { ...config, lead: undefined, call: undefined };
  const snapshot = await collectAnalytics(trafficOnly, 'fixture-token', async (_url, init) => {
    const report = JSON.parse(String(init?.body));
    const rows = report.dateRanges[0].endDate === '2026-12-02' ? [row([], ['5', '2'])] : [];
    return Response.json({ rows, metricHeaders: headers(['sessions', 'engagedSessions']) });
  }, now);
  assert.equal(snapshot.current.sessions, 5);
  assert.equal(snapshot.previous.sessions, null);
});

test('registering a key event midway through the prior period leaves the prior rate unavailable', async () => {
  const snapshot = await collectAnalytics({ ...config, leadKeyEventFrom: '2026-10-24' }, 'fixture-token', async (url, init) => {
    if (String(url).endsWith('/metadata')) return Response.json({ metrics: [{ apiName: 'sessionKeyEventRate:generate_lead' }] });
    const report = JSON.parse(String(init?.body));
    const metrics = report.metrics.map(({ name }: { name: string }) => name);
    if (metrics.includes('sessions')) {
      const isCurrent = report.dateRanges[0].endDate === '2026-12-02';
      assert.equal(metrics.includes('sessionKeyEventRate:generate_lead'), isCurrent);
      return Response.json({ rows: [row([], isCurrent ? ['5', '2', '0.2'] : ['5', '2'])], metricHeaders: report.metrics });
    }
    return Response.json({ rows: [], metricHeaders: report.metrics });
  }, now);
  assert.equal(snapshot.current.leads?.sessionRate, 0.2);
  assert.equal(snapshot.previous.leads?.sessionRate, null);
});

test('reports the share of public website sessions with a confirmed lead when the key-event date is unavailable', async () => {
  const snapshot = await collectAnalytics({ ...config, leadKeyEventFrom: undefined, call: undefined }, 'fixture-token', async (url, init) => {
    assert.match(String(url), /:runReport$/);
    const report = JSON.parse(String(init?.body));
    const metrics = report.metrics.map(({ name }: { name: string }) => name);
    const filter = JSON.stringify(report.dimensionFilter);
    const current = report.dateRanges[0].endDate === '2026-12-02';
    const response = (rows: ReturnType<typeof row>[], metadata = {}) =>
      Response.json({ rows, metricHeaders: report.metrics, metadata });
    if (metrics.includes('eventCount')) {
      assert.match(filter, /generate_lead/);
      assert.match(filter, /alwaysreadyrepair\.com/);
      if (report.dimensions?.length) return response([row(['/contact', 'Direct'], ['3'])]);
      if (metrics.includes('sessions')) return response(current ? [row([], ['3', '2'])] : []);
      return response(current ? [row([], ['3'])] : []);
    }
    if (filter.includes('hostName')) return response([row([], ['80', '59'])], { subjectToThresholding: !current });
    return response([row([], ['100', '71'])]);
  }, now);
  assert.equal(snapshot.current.sessions, 80);
  assert.equal(snapshot.current.leads?.count, 3);
  assert.equal(snapshot.current.leads?.sessionRate, 2 / 80);
  assert.equal(snapshot.previous.leads?.count, 0);
  assert.equal(snapshot.previous.leads?.sessionRate, null);
});
