import type { CrawlerCheck, ReadinessCheck, TrackerAccess } from '../../domain/aeo.ts';
import { SITE_DOMAIN } from '../../data/seo/targets.ts';
import { mapTrackerJobs } from './aeo-tracker.ts';

const ORIGIN = `https://www.${SITE_DOMAIN}`;
const ARR_ORIGINS = new Set([ORIGIN, `https://${SITE_DOMAIN}`]);
const PATHS = ['/', '/llms.txt'];
const AGENTS = ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Googlebot'];
const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface FetchResult { status: number; contentType: string; text: string }

async function fetchArr(path: string, userAgent: string, request: typeof fetch, accept?: string): Promise<FetchResult | null> {
  let url = new URL(path, ORIGIN);
  const signal = AbortSignal.timeout(6_000);
  try {
    for (let hop = 0; hop < 4; hop++) {
      if (!ARR_ORIGINS.has(url.origin) || url.username || url.password) return null;
      const response = await request(url, {
        redirect: 'manual', signal, headers: { 'User-Agent': userAgent, ...(accept ? { Accept: accept } : {}) }
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) return null;
        url = new URL(location, url);
        continue;
      }
      const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
      if (!accept || !response.ok || !response.body) {
        await response.body?.cancel();
        return { status: response.status, contentType, text: '' };
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let text = '', remaining = 65_536;
      try {
        while (remaining > 0) {
          const { value, done } = await reader.read();
          if (done) break;
          text += decoder.decode(value.subarray(0, remaining), { stream: true });
          remaining -= value.length;
        }
        text += decoder.decode();
      } finally {
        await reader.cancel();
      }
      return { status: response.status, contentType, text };
    }
  } catch {
    return null;
  }
  return null;
}

const ok = (status: number) => status >= 200 && status < 300;

function crawlerOutcome(browserStatus: number | null, status: number | null): CrawlerCheck['outcome'] {
  if (browserStatus === null || status === null) return 'inconclusive';
  if (!ok(browserStatus)) return 'site-unavailable';
  if (ok(status)) return 'reachable';
  return [401, 403, 429, 451].includes(status) ? 'restricted' : 'inconclusive';
}

const metadata = [
  { label: 'llms.txt', path: '/llms.txt', accept: 'text/plain, text/markdown', found: (r: FetchResult) => usableText(r) },
  { label: 'llms-full.txt', path: '/llms-full.txt', accept: 'text/plain, text/markdown', found: (r: FetchResult) => usableText(r) },
  { label: 'Sitemap XML', path: '/sitemap.xml', accept: 'application/xml, text/xml', found: (r: FetchResult) => /<(urlset|sitemapindex)\b/i.test(r.text) },
  { label: 'Robots policy', path: '/robots.txt', accept: 'text/plain', found: (r: FetchResult) => usableText(r) && /^\s*User-agent\s*:/im.test(r.text) },
  { label: 'Content-Signal', path: '/robots.txt', accept: 'text/plain', found: (r: FetchResult) => usableText(r) && /^\s*Content-Signal\s*:/im.test(r.text) },
  { label: 'Markdown response', path: '/', accept: 'text/markdown', found: (r: FetchResult) => r.contentType === 'text/markdown' && usableText(r) },
  { label: 'Markdown alternative link', path: '/', accept: 'text/html', found: (r: FetchResult) => /<link\b[^>]*\btype\s*=\s*["']text\/markdown["']/i.test(r.text) },
  { label: 'Security contact', path: '/.well-known/security.txt', accept: 'text/plain', found: (r: FetchResult) => usableText(r) && /^\s*Contact\s*:/im.test(r.text) },
  { label: 'API catalog', path: '/.well-known/api-catalog', accept: 'application/linkset+json, application/linkset', found: (r: FetchResult) => /^application\/(?:linkset|json)/.test(r.contentType) && usableText(r) },
  { label: 'MCP server card', path: '/.well-known/mcp/server-card.json', accept: 'application/json', found: (r: FetchResult) => r.contentType === 'application/json' && usableText(r) },
  { label: 'ACP document', path: '/.well-known/acp.json', accept: 'application/json', found: (r: FetchResult) => r.contentType === 'application/json' && usableText(r) },
  { label: 'UCP document', path: '/.well-known/ucp.json', accept: 'application/json', found: (r: FetchResult) => r.contentType === 'application/json' && usableText(r) }
];

function usableText(result: FetchResult) {
  return result.contentType !== 'text/html' && !!result.text.trim() && !/^\s*<(?:!doctype\s+html|html\b)/i.test(result.text);
}

export async function collectTrackerAccess(request: typeof fetch = fetch, date = new Date().toISOString()): Promise<TrackerAccess> {
  const probes = PATHS.flatMap((path) => ['browser', ...AGENTS].map((agent) => ({ path, agent })));
  const statuses = await mapTrackerJobs(probes, 5, async ({ path, agent }) => {
    const response = await fetchArr(path, agent === 'browser' ? BROWSER : `${agent}/1.0`, request);
    return { path, agent, status: response?.status ?? null };
  });
  const crawlers = statuses.filter(({ agent }) => agent !== 'browser').map((row): CrawlerCheck => {
    const browserStatus = statuses.find(({ path, agent }) => path === row.path && agent === 'browser')?.status ?? null;
    return { ...row, browserStatus, outcome: crawlerOutcome(browserStatus, row.status) };
  });
  const pending = new Map<string, Promise<FetchResult | null>>();
  const readiness = await mapTrackerJobs(metadata, 5, async ({ label, path, accept, found }): Promise<ReadinessCheck> => {
    const key = `${path}:${accept}`;
    const fetchResult = pending.get(key) ?? fetchArr(path, BROWSER, request, accept);
    pending.set(key, fetchResult);
    const result = await fetchResult;
    const outcome = !result || !ok(result.status) && ![404, 410].includes(result.status)
      ? 'inconclusive' : ok(result.status) && found(result) ? 'found' : 'missing';
    return { label, outcome };
  });
  return { date, crawlers, readiness };
}
