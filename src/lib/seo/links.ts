/* Link checks for the site crawl: which pages link where, and what that says about the site's structure. Pure
 * functions over HTML strings and crawl results, so the crawl (scripts/seo-refresh.ts) only fetches.
 *
 * These cover what Semrush's Site Audit checks and the page-by-page audit can't see: pages no other page links to,
 * pages reachable by one link only, pages missing from the sitemap, links to broken or redirecting URLs, and links
 * with no anchor text. Regex over HTML, like audit.ts: only <a> tags are needed, not a DOM. */

import type { AuditIssue } from '../../domain/seo.ts';
import { ownedDomain } from './match.ts';

export interface PageLinks {
  /** Same-site page URLs (absolute, fragment and query removed), each once. Files such as PDFs and images are left
   *  out. The query is dropped because on the site it only pages through CMS lists (`?6767375d_page=2`) or tags
   *  campaigns: auditing those URLs would count every page several times and report false duplicate titles. */
  internal: string[];
  /** Same-site links that carry a query (list pagination), with the query kept, each once. The crawl fetches them
   *  only for their links, which count as links from the page without the query. */
  paged: string[];
  /** Off-site http(s) URLs, each once. */
  external: string[];
  /** Links whose anchor has no text, no aria-label or title and no image alt text. */
  emptyAnchors: number;
}

export interface CrawledPage {
  url: string;
  status: number;
  /** Null when the page wasn't HTML or wasn't parsed (errors, redirects). */
  links: PageLinks | null;
}

export interface LinkFindings {
  /** Distinct other crawled pages that link here. */
  inlinks: number;
  inSitemap: boolean;
  issues: AuditIssue[];
}

const issue = (code: string, severity: AuditIssue['severity'], message: string): AuditIssue => ({ code, severity, message, aeo: false });

const FILE = /\.(?:jpe?g|png|gif|webp|avif|svg|ico|pdf|zip|docx?|xlsx?|mp4|mov|mp3|css|js|json|xml|txt)$/i;

const decodeHref = (s: string) => s.replace(/&amp;/g, '&').replace(/&#38;/g, '&').trim();

/** One key per page: protocol, www, trailing slash and fragment don't make a different page; the query does. */
export function urlKey(raw: string): string {
  try {
    const u = new URL(raw);
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${path}${u.search}`;
  } catch {
    return raw;
  }
}

/** The <a href> links on one page, resolved against its URL. */
export function extractLinks(html: string, pageUrl: string, siteDomain: string): PageLinks {
  const internal = new Map<string, string>();
  const external = new Map<string, string>();
  const paged = new Map<string, string>();
  let emptyAnchors = 0;
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = m[1]!, inner = m[2]!;
    const raw = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const href = decodeHref(raw?.[1] ?? raw?.[2] ?? raw?.[3] ?? '');
    if (!href || href.startsWith('#')) continue;
    let u: URL;
    try {
      u = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
    u.hash = '';
    const labelled = /\b(?:aria-label|title)\s*=\s*["'][^"']*\S[^"']*["']/i.test(attrs);
    const altText = [...inner.matchAll(/<img\b[^>]*\balt\s*=\s*["']([^"']*)["']/gi)].some((a) => a[1]!.trim());
    const text = inner.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').trim();
    if (!text && !labelled && !altText) emptyAnchors++;
    if (ownedDomain(u.hostname, siteDomain)) {
      if (FILE.test(u.pathname)) continue;
      if (u.search) paged.set(urlKey(u.href), paged.get(urlKey(u.href)) ?? u.href);
      u.search = '';
      internal.set(urlKey(u.href), internal.get(urlKey(u.href)) ?? u.href);
    } else external.set(u.href, u.href);
  }
  return { internal: [...internal.values()], external: [...external.values()], paged: [...paged.values()], emptyAnchors };
}

/** External statuses that mean the link is dead. 401/403/405/429/999 usually mean the site refuses bots, and a
 *  network failure (0) may be a slow server, so neither is reported as broken. */
export const deadExternal = (status: number) => status === 404 || status === 410 || status >= 500;

const path = (u: string) => u.replace(/^https?:\/\/[^/]+/, '') || '/';
const list = (xs: string[]) => `${xs.slice(0, 3).join(', ')}${xs.length > 3 ? ` and ${xs.length - 3} more` : ''}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Link-structure findings for every crawled page. `sitemap` holds urlKey()s of the sitemap's URLs; `external`
 *  maps each checked external URL to its HTTP status. Internal links to pages the crawl didn't reach are ignored. */
export function linkGraph(pages: CrawledPage[], opts: { home: string; sitemap: Set<string>; external: Map<string, number> }): Map<string, LinkFindings> {
  const byKey = new Map(pages.map((p) => [urlKey(p.url), p]));
  const linkedFrom = new Map<string, Set<string>>();
  for (const p of pages) {
    const from = urlKey(p.url);
    for (const target of p.links?.internal ?? []) {
      const to = urlKey(target);
      if (to === from) continue;
      linkedFrom.set(to, (linkedFrom.get(to) ?? new Set()).add(from));
    }
  }
  const homeKey = urlKey(opts.home);
  const out = new Map<string, LinkFindings>();
  for (const p of pages) {
    const key = urlKey(p.url);
    const inlinks = linkedFrom.get(key)?.size ?? 0;
    const inSitemap = opts.sitemap.has(key);
    const issues: AuditIssue[] = [];
    const links = p.links;
    if (links) {
      const targets = links.internal.map((u) => byKey.get(urlKey(u))).filter((t) => !!t);
      const broken = targets.filter((t) => t.status >= 400 || t.status === 0);
      const redirects = targets.filter((t) => t.status >= 300 && t.status < 400);
      const dead = links.external.filter((u) => deadExternal(opts.external.get(u) ?? 0));
      if (broken.length) issues.push(issue('broken-internal-link', 'high', `Links to ${plural(broken.length, 'broken page')}: ${list(broken.map((t) => `${path(t.url)} (${t.status || 'no response'})`))}.`));
      if (redirects.length) issues.push(issue('link-to-redirect', 'low', `Links to ${plural(redirects.length, 'URL')} that redirect: ${list(redirects.map((t) => path(t.url)))}. Link to the final URL instead.`));
      if (dead.length) issues.push(issue('broken-external-link', 'medium', `Links to ${plural(dead.length, 'external page')} that return an error: ${list(dead.map((u) => `${u} (${opts.external.get(u)})`))}.`));
      if (links.emptyAnchors) issues.push(issue('links-no-anchor', 'low', `${plural(links.emptyAnchors, 'link has', 'links have')} no anchor text, so Google and screen readers can't tell where ${links.emptyAnchors === 1 ? 'it goes' : 'they go'}.`));
    }
    if (p.status >= 200 && p.status < 300 && key !== homeKey) {
      if (inlinks === 0 && inSitemap) issues.push(issue('orphan-page', 'medium', 'No other crawled page links here; only the sitemap points to it.'));
      else if (inlinks === 1) issues.push(issue('one-inlink', 'low', 'Only one other page links here.'));
      if (!inSitemap) issues.push(issue('not-in-sitemap', 'low', 'Found by following links, but not listed in the sitemap.'));
    }
    out.set(p.url, { inlinks, inSitemap, issues });
  }
  return out;
}
