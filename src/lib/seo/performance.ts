import type { LighthouseResult, WebVitalsResult } from '../../domain/seo.ts';

export const PERFORMANCE_ORIGIN = 'https://www.alwaysreadyrepair.com';
const pages = ['/', '/contact-us', '/service-areas/orland-park'].map((path) => new URL(path, PERFORMANCE_ORIGIN).href);
const strategies = ['mobile', 'desktop'] as const;
const fieldDevices = [
  { device: 'all', formFactor: undefined },
  { device: 'mobile', formFactor: 'PHONE' },
  { device: 'desktop', formFactor: 'DESKTOP' },
] as const;
const metricNames = ['largest_contentful_paint', 'interaction_to_next_paint', 'cumulative_layout_shift'] as const;

function metric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function fieldDate(value: unknown): string | null {
  const parts = value as { year?: number; month?: number; day?: number } | null;
  if (!parts?.year || !parts.month || !parts.day) return null;
  const text = [parts.year, String(parts.month).padStart(2, '0'), String(parts.day).padStart(2, '0')].join('-');
  const timestamp = Date.parse(text);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === text ? text : null;
}

async function googleJson<T>(fetcher: typeof fetch, key: string, endpoint: string, name: string, init: RequestInit, missing = false): Promise<T | null> {
  const url = new URL(endpoint);
  url.searchParams.set('key', key);
  let response: Response;
  try {
    response = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(missing ? 30_000 : 210_000) });
  } catch {
    throw new Error(name + ' request failed.');
  }
  const value = await response.json().catch(() => null);
  if (missing && response.status === 404 && value?.error?.status === 'NOT_FOUND') return null;
  if (!response.ok) throw new Error(name + ' returned HTTP ' + response.status + '.');
  if (!value || typeof value !== 'object') throw new Error(name + ' returned invalid data.');
  return value as T;
}

type LighthouseResponse = {
  lighthouseResult?: {
    runtimeError?: unknown;
    finalDisplayedUrl?: string;
    finalUrl?: string;
    categories?: { performance?: { score?: number } };
    audits?: Record<string, { numericValue?: number }>;
  };
};

async function lighthouseAudit(fetcher: typeof fetch, key: string, url: string, device: LighthouseResult['device']): Promise<LighthouseResult> {
  const endpoint = new URL('https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed');
  endpoint.search = new URLSearchParams({ url, strategy: device, category: 'performance' }).toString();
  const result = (await googleJson<LighthouseResponse>(fetcher, key, endpoint.href, 'PageSpeed Insights', {}))?.lighthouseResult;
  const score = metric(result?.categories?.performance?.score);
  if (!result || result.runtimeError || score === null || score > 1) throw new Error('PageSpeed Insights returned no valid performance audit.');
  const finalUrl = result.finalDisplayedUrl ?? result.finalUrl;
  if (!finalUrl || new URL(finalUrl).origin !== PERFORMANCE_ORIGIN ||
      new URL(finalUrl).pathname.replace(/\/$/, '') !== new URL(url).pathname.replace(/\/$/, '')) {
    throw new Error('PageSpeed Insights audited a different page.');
  }
  const audit = (id: string) => metric(result.audits?.[id]?.numericValue);
  return { url, device, score: Math.round(score * 100), lcpMs: audit('largest-contentful-paint'),
    cls: audit('cumulative-layout-shift'), blockingMs: audit('total-blocking-time') };
}

type ChromeResponse = {
  record?: {
    key?: { origin?: string };
    collectionPeriod?: { firstDate?: unknown; lastDate?: unknown };
    metrics?: Partial<Record<typeof metricNames[number], { percentiles?: { p75?: number | string } }>>;
  };
};

async function fieldMetrics(fetcher: typeof fetch, key: string, selection: typeof fieldDevices[number]): Promise<WebVitalsResult> {
  const { device, formFactor } = selection;
  const result = await googleJson<ChromeResponse>(fetcher, key, 'https://chromeuxreport.googleapis.com/v1/records:queryRecord', 'Chrome UX Report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ origin: PERFORMANCE_ORIGIN, formFactor, metrics: metricNames }),
  }, true);
  if (!result) return { device, metrics: null };
  const record = result.record;
  const firstDate = fieldDate(record?.collectionPeriod?.firstDate);
  const lastDate = fieldDate(record?.collectionPeriod?.lastDate);
  if (record?.key?.origin !== PERFORMANCE_ORIGIN || !firstDate || !lastDate || firstDate > lastDate || !record.metrics) {
    throw new Error('Chrome UX Report returned an invalid origin record.');
  }
  const cls = record.metrics.cumulative_layout_shift?.percentiles?.p75;
  return { device, metrics: {
    firstDate, lastDate,
    lcpMs: metric(record.metrics.largest_contentful_paint?.percentiles?.p75),
    inpMs: metric(record.metrics.interaction_to_next_paint?.percentiles?.p75),
    cls: metric(typeof cls === 'string' && /^\d+(\.\d+)?$/.test(cls) ? Number(cls) : cls),
  } };
}

export async function collectLighthouse(key: string, fetcher = fetch, urls: readonly string[] = pages): Promise<LighthouseResult[]> {
  if (!key.trim()) throw new Error('The production Google performance API key is missing.');
  for (const url of urls) {
    const target = new URL(url);
    if (target.origin !== PERFORMANCE_ORIGIN || target.search || target.hash || target.username || target.password) {
      throw new Error('PageSpeed Insights requires a public ARR website URL without query parameters.');
    }
  }
  const audits = await Promise.allSettled(urls.flatMap((url) =>
    strategies.map((strategy) => lighthouseAudit(fetcher, key, url, strategy))));
  const completed = audits.flatMap((audit) => audit.status === 'fulfilled' ? [audit.value] : []);
  if (!completed.length) {
    const failure = audits.find((audit) => audit.status === 'rejected');
    throw failure?.reason ?? new Error('PageSpeed Insights returned no audits.');
  }
  return completed;
}

export function collectCrux(key: string, fetcher = fetch): Promise<WebVitalsResult[]> {
  if (!key.trim()) throw new Error('The production Google performance API key is missing.');
  return Promise.all(fieldDevices.map((device) => fieldMetrics(fetcher, key, device)));
}
