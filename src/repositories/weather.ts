import type { WeatherAlert, WeatherArea } from '../domain/types.ts';
import type { WeatherRepository } from './types.ts';

const BASE = 'https://weather.visualcrossing.com/VisualCrossingWebServices/rest/services/timeline';
const AREAS: (WeatherArea & { location: string })[] = [
  { id: 'mdw-north', name: 'North / Midway', stationId: '60453', nwsGrid: 'Visual Crossing', location: '60453,US', zips: ['60527', '60521', '60525', '60439', '60480', '60453'] },
  { id: 'orland', name: 'Orland / Tinley', stationId: '60462', nwsGrid: 'Visual Crossing', location: '60462,US', zips: ['60464', '60465', '60463', '60482', '60491', '60467', '60462', '60477', '60452', '60451', '60448', '60487', '60478', '60423'] }
];

type WeatherDay = { datetime: string; tempmax: number | null; tempmin: number | null; temp?: number | null; precip?: number | null; snow?: number | null; precipprob?: number | null; conditions?: string | null };
type Timeline = { days?: WeatherDay[]; alerts?: { event?: string; headline?: string; onset?: string; ends?: string }[] };
const cache = new Map<string, { expires: number; response: Promise<Timeline> }>();

function severity(event: string): WeatherAlert['severity'] {
  if (/extreme|tornado emergency/i.test(event)) return 'extreme';
  if (/warning|severe/i.test(event)) return 'severe';
  if (/watch|advisory/i.test(event)) return 'moderate';
  return 'minor';
}

function validDay(day: WeatherDay): day is WeatherDay & { tempmax: number; tempmin: number } {
  return /^\d{4}-\d{2}-\d{2}$/.test(day.datetime) && Number.isFinite(day.tempmax) && Number.isFinite(day.tempmin);
}

function weatherSource(label: string) {
  return { source: 'visual-crossing' as const, label, retrievedAt: new Date().toISOString() };
}

export function visualCrossingWeather(key: string | undefined): WeatherRepository {
  const activeAreas = key ? AREAS : [];
  const area = (id: string) => activeAreas.find((candidate) => candidate.id === id);

  async function timeline(target: (typeof AREAS)[number], dates?: { from: string; to: string }): Promise<Timeline> {
    if (dates && ![dates.from, dates.to].every((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))) throw new Error('Invalid weather observation range.');
    const range = dates ? `/${dates.from}/${dates.to}` : '';
    const cacheKey = `${target.id}:${range}`;
    const now = Date.now();
    const existing = cache.get(cacheKey);
    if (existing && existing.expires > now) return existing.response;
    for (const [id, entry] of cache) if (entry.expires <= now) cache.delete(id);
    const query = new URLSearchParams({
      key: key!, unitGroup: 'us', contentType: 'json', include: dates ? 'days' : 'days,alerts',
      elements: dates ? 'datetime,tempmax,tempmin,temp,precip,snow' : 'datetime,tempmax,tempmin,precipprob,conditions'
    });
    const response = (async () => {
      const result = await fetch(`${BASE}/${encodeURIComponent(target.location)}${range}?${query}`, { signal: AbortSignal.timeout(8_000), redirect: 'error' });
      if (!result.ok) throw new Error(`Visual Crossing request failed (${result.status}).`);
      return await result.json() as Timeline;
    })();
    cache.set(cacheKey, { expires: now + (dates ? 60 : 15) * 60_000, response });
    try {
      return await response;
    } catch (error) {
      if (cache.get(cacheKey)?.response === response) cache.delete(cacheKey);
      throw error;
    }
  }

  return {
    async areas() { return activeAreas.map(({ location: _location, ...details }) => details); },
    async observations(areaId, from, to) {
      const target = area(areaId);
      if (!target) return [];
      const { days } = await timeline(target, { from, to });
      const source = weatherSource('Visual Crossing historical weather');
      return (days ?? []).filter(validDay).map((day) => {
        const average = day.temp ?? (day.tempmax + day.tempmin) / 2;
        return {
          areaId, date: day.datetime, tMaxF: day.tempmax, tMinF: day.tempmin, tAvgF: average,
          hdd: Math.max(0, 65 - average), cdd: Math.max(0, average - 65),
          precipIn: Math.max(0, day.precip ?? 0), snowIn: Math.max(0, day.snow ?? 0), source
        };
      });
    },
    async normals() { return []; },
    async forecast(areaId) {
      const target = area(areaId);
      if (!target) return null;
      const { days } = await timeline(target);
      const periods = (days ?? []).filter(validDay).slice(0, 7).map((day) => ({
        date: day.datetime, highF: day.tempmax, lowF: day.tempmin,
        summary: day.conditions || 'Forecast available', precipChance: Math.min(100, Math.max(0, day.precipprob ?? 0))
      }));
      const source = weatherSource('Visual Crossing Timeline Weather API');
      return periods.length ? { areaId, issuedAt: source.retrievedAt, periods, source } : null;
    },
    async alerts(areaId) {
      const targets = areaId ? activeAreas.filter((target) => target.id === areaId) : activeAreas;
      const source = weatherSource('Visual Crossing weather alerts');
      return (await Promise.all(targets.map(async (target) => {
        const { alerts } = await timeline(target);
        return (alerts ?? []).flatMap(({ event, headline, onset, ends }, index) => event && onset && ends ? [{
          id: `vc-${target.id}-${index}-${onset}`, areaId: target.id, event, headline: headline || event,
          severity: severity(event), onset, ends, source
        }] : []);
      }))).flat();
    }
  };
}
