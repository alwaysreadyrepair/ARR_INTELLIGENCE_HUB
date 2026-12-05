import type { WeatherAlert, WeatherArea, WeatherForecastPeriod } from '../domain/types.ts';
import type { WeatherRepository } from './types.ts';

const NWS = 'https://api.weather.gov';
const NOAA = 'https://www.ncei.noaa.gov/access/services/data/v1';
const MINUTE = 60_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const areas: (WeatherArea & { point: string; stationName: string })[] = [
  { id: 'mdw-north', name: 'North / Midway', stationId: 'USC00111577', stationName: 'Chicago Midway 3 SW', nwsGrid: 'LOT/72,66', point: '41.7199,-87.7479', zips: ['60527', '60521', '60525', '60439', '60480', '60453', '60643', '60655', '60805'] },
  { id: 'orland', name: 'Orland / Tinley', stationId: 'USC00117457', stationName: 'Romeoville WFO', nwsGrid: 'LOT/69,61', point: '41.6303,-87.8539', zips: ['60464', '60465', '60463', '60482', '60491', '60467', '60462', '60477', '60452', '60451', '60448', '60487', '60478', '60423'] }
];
const findArea = (id: string) => areas.find((area) => area.id === id);

type NoaaRow = Record<string, string | undefined>;
type NwsPeriod = {
  startTime: string; isDaytime: boolean; temperature: number; temperatureUnit: string; shortForecast: string;
  probabilityOfPrecipitation?: { value: number | null };
};
type NwsAlert = {
  id: string; properties: { event: string; headline: string | null; onset: string | null; effective: string; ends: string | null; expires: string; severity: string };
};

const cache = new Map<string, { expires: number; data: Promise<unknown> }>();

async function json<T>(url: string, provider: string, maxAge: number): Promise<T> {
  const now = Date.now();
  const cached = cache.get(url);
  if (cached && cached.expires > now) return await cached.data as T;
  for (const [key, entry] of cache) if (entry.expires <= now) cache.delete(key);

  const data = (async () => {
    const response = await fetch(url, {
      headers: { Accept: 'application/geo+json, application/json', 'User-Agent': 'ARR Intelligence Hub (hub.arrhvac.dev)' },
      redirect: 'error', signal: AbortSignal.timeout(8_000)
    });
    if (!response.ok) throw new Error(`${provider} returned HTTP ${response.status}.`);
    return response.json();
  })();
  cache.set(url, { expires: now + maxAge, data });
  try {
    return await data as T;
  } catch (error) {
    if (cache.get(url)?.data === data) cache.delete(url);
    throw error;
  }
}

function noaa(params: Record<string, string>, maxAge: number) {
  const query = new URLSearchParams({ format: 'json', units: 'standard', ...params });
  return json<NoaaRow[]>(`${NOAA}?${query}`, 'NOAA NCEI', maxAge);
}

function number(value: string | undefined): number | null {
  if (!value?.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function severity(value: string): WeatherAlert['severity'] {
  switch (value.toLowerCase()) {
    case 'extreme': return 'extreme';
    case 'severe': return 'severe';
    case 'moderate': return 'moderate';
    default: return 'minor';
  }
}

const nwsSource = () => ({ source: 'nws' as const, label: 'National Weather Service', retrievedAt: new Date().toISOString() });

export function noaaWeather(): WeatherRepository {
  return {
    async areas() { return areas.map(({ point: _point, stationName: _stationName, ...area }) => area); },
    async observations(areaId, from, to) {
      const area = findArea(areaId);
      if (!area) return [];
      if (!DATE.test(from) || !DATE.test(to) || from > to) throw new Error('Invalid weather observation range.');
      const rows = await noaa({ dataset: 'daily-summaries', stations: area.stationId, dataTypes: 'TMAX,TMIN,PRCP,SNOW', startDate: from, endDate: to }, 60 * MINUTE);
      const source = { source: 'noaa-ncei' as const, label: `NOAA NCEI daily summaries · ${area.stationName}`, retrievedAt: new Date().toISOString() };
      return rows.flatMap((row) => {
        const { DATE: date } = row;
        const tMaxF = number(row.TMAX), tMinF = number(row.TMIN);
        if (!date || !DATE.test(date) || tMaxF == null || tMinF == null || tMaxF < tMinF) return [];
        const tAvgF = (tMaxF + tMinF) / 2;
        return [{ areaId, date, tMaxF, tMinF, tAvgF, hdd: Math.max(0, 65 - tAvgF), cdd: Math.max(0, tAvgF - 65), precipIn: number(row.PRCP), snowIn: number(row.SNOW), source }];
      }).sort((a, b) => a.date.localeCompare(b.date));
    },
    async normals(areaId) {
      const area = findArea(areaId);
      if (!area) return [];
      const rows = await noaa({ dataset: 'normals-monthly-1991-2020', stations: area.stationId, dataTypes: 'MLY-HTDD-NORMAL,MLY-CLDD-NORMAL,MLY-PRCP-NORMAL' }, 24 * 60 * MINUTE);
      return rows.flatMap((row) => {
        const month = number(row.DATE), hdd = number(row['MLY-HTDD-NORMAL']);
        const cdd = number(row['MLY-CLDD-NORMAL']), precipIn = number(row['MLY-PRCP-NORMAL']);
        if (month == null || !Number.isInteger(month) || month < 1 || month > 12 || hdd == null || cdd == null || precipIn == null) return [];
        return [{ areaId, month, hdd, cdd, precipIn }];
      });
    },
    async forecast(areaId) {
      const area = findArea(areaId);
      if (!area) return null;
      const { properties } = await json<{ properties: { updateTime: string; periods: NwsPeriod[] } }>(`${NWS}/gridpoints/${area.nwsGrid}/forecast`, 'National Weather Service', 15 * MINUTE);
      const dates = new Map<string, WeatherForecastPeriod>();
      for (const period of properties.periods) {
        // The offset in startTime marks the date locally, including nights that continue into the next day.
        const date = period.startTime.slice(0, 10);
        if (!DATE.test(date) || period.temperatureUnit !== 'F' || !Number.isFinite(period.temperature)) continue;
        const day = dates.get(date) ?? { date, highF: null, lowF: null, summary: period.shortForecast, precipChance: null };
        if (period.isDaytime) {
          day.highF = period.temperature;
          day.summary = period.shortForecast;
        } else {
          day.lowF = period.temperature;
        }
        const chance = period.probabilityOfPrecipitation?.value;
        if (typeof chance === 'number' && chance >= 0 && chance <= 100) day.precipChance = Math.max(day.precipChance ?? chance, chance);
        dates.set(date, day);
      }
      const periods = [...dates.values()].slice(0, 7);
      return periods.length ? { areaId, issuedAt: properties.updateTime, periods, source: nwsSource() } : null;
    },
    async alerts(areaId) {
      const targets = areaId ? areas.filter((area) => area.id === areaId) : areas;
      const source = nwsSource();
      const results = await Promise.all(targets.map(async (area) => {
        const { features } = await json<{ features: NwsAlert[] }>(`${NWS}/alerts/active?point=${area.point}`, 'National Weather Service', 5 * MINUTE);
        return features.map(({ id, properties: alert }) => ({
          id, areaId: area.id, event: alert.event, headline: alert.headline || alert.event,
          onset: alert.onset || alert.effective, ends: alert.ends || alert.expires, severity: severity(alert.severity), source
        }));
      }));
      return results.flat();
    }
  };
}
