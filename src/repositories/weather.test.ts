import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getRepositories } from './index.ts';

const env = { DATA_SOURCE: 'supabase', SUPABASE_URL: 'https://arr.example.com', SUPABASE_SECRET_KEY: 'fixture' };

test('the live Hub has weather areas even when it has no Visual Crossing key', async () => {
  const areas = await getRepositories(env).weather.areas();
  assert.deepEqual(areas.map(({ id, stationId }) => [id, stationId]), [
    ['mdw-north', 'USC00111577'], ['orland', 'USC00117457']
  ]);
});

test('the NWS forecast keeps local calendar dates, overnight lows, and missing readings', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.origin + url.pathname, 'https://api.weather.gov/gridpoints/LOT/69,61/forecast');
    assert.ok(new Headers(init?.headers).get('user-agent')?.includes('hub.arrhvac.dev'));
    const period = (startTime: string, isDaytime: boolean, temperature: number, chance: number | null) => ({
      startTime, isDaytime, temperature, temperatureUnit: 'F', shortForecast: 'Partly Cloudy', probabilityOfPrecipitation: { value: chance }
    });
    return Response.json({ properties: { updateTime: '2026-12-05T18:56:03+00:00', periods: [
      period('2026-12-05T18:00:00-06:00', false, 29, null),
      period('2026-12-06T06:00:00-06:00', true, 42, 17),
      period('2026-12-06T18:00:00-06:00', false, 31, 25)
    ] } });
  });
  const forecast = await getRepositories(env).weather.forecast('orland');
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(forecast?.source.source, 'nws');
  assert.equal(forecast?.issuedAt, '2026-12-05T18:56:03+00:00');
  assert.deepEqual(forecast?.periods.map(({ date, highF, lowF, precipChance }) => [date, highF, lowF, precipChance]), [
    ['2026-12-05', null, 29, null], ['2026-12-06', 42, 31, 25]
  ]);
});

test('NOAA history uses the area station and keeps missing snow distinct from zero', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    assert.equal(url.origin, 'https://www.ncei.noaa.gov');
    assert.equal(url.searchParams.get('dataset'), 'daily-summaries');
    assert.equal(url.searchParams.get('stations'), 'USC00111577');
    assert.equal(url.searchParams.get('units'), 'standard');
    return Response.json([
      { DATE: '2026-11-23', TMAX: '44', TMIN: '20', PRCP: '0.1' },
      { DATE: '2026-11-22', TMAX: '46', TMIN: '25', PRCP: '0', SNOW: '0' },
      { DATE: '2026-11-24', PRCP: '0.4' }
    ]);
  });
  const records = await getRepositories(env).weather.observations('mdw-north', '2026-11-22', '2026-11-24');
  assert.deepEqual(records.map(({ date, hdd, snowIn }) => [date, hdd, snowIn]), [
    ['2026-11-22', 29.5, 0], ['2026-11-23', 33, null]
  ]);
  assert.equal(records[0]?.source.source, 'noaa-ncei');
});

test('NWS active alerts use the area point and published effective and expiration times', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    assert.equal(url.origin + url.pathname, 'https://api.weather.gov/alerts/active');
    assert.equal(url.searchParams.get('point'), '41.7199,-87.7479');
    return Response.json({ features: [{ id: 'test-alert', properties: {
      event: 'Winter Weather Advisory', headline: null, onset: null, effective: '2026-12-05T16:00:00-06:00',
      ends: null, expires: '2026-12-06T06:00:00-06:00', severity: 'Moderate'
    } }] });
  });
  const [alert] = await getRepositories(env).weather.alerts('mdw-north');
  assert.equal(alert?.headline, 'Winter Weather Advisory');
  assert.equal(alert?.severity, 'moderate');
  assert.equal(alert?.onset, '2026-12-05T16:00:00-06:00');
  assert.equal(alert?.ends, '2026-12-06T06:00:00-06:00');
});

test('NOAA climate normals preserve the published monthly degree days', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get('dataset'), 'normals-monthly-1991-2020');
    return Response.json([{ DATE: '01', 'MLY-HTDD-NORMAL': '1273.8', 'MLY-CLDD-NORMAL': '0.0', 'MLY-PRCP-NORMAL': '2.19' }]);
  });
  assert.deepEqual(await getRepositories(env).weather.normals('orland'), [{ areaId: 'orland', month: 1, hdd: 1273.8, cdd: 0, precipIn: 2.19 }]);
});
