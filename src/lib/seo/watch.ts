/* Competitor watch: build one month from the SEO and listings snapshots and a site check, merge it into the
 * history, and describe what changed between two months in plain sentences (rules, not a model). */
import { createHash } from 'node:crypto';
import type { CompetitorWatchSnapshot, WatchChange, WatchedCompetitor, WatchedPage, WatchMonth } from '../../domain/competitor-watch.ts';
import type { SeoSnapshot } from '../../domain/seo.ts';
import type { ListingsSnapshot } from '../../domain/listings.ts';

export const normDomain = (d: string) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
const hostOf = (u: string | null) => { try { return u ? normDomain(new URL(u).hostname) : null; } catch { return null; } };

export const adLibraryUrl = (name: string) =>
  `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=US&q=${encodeURIComponent(name)}&search_type=keyword_unordered`;

export interface MonthInputs {
  month: string;
  takenAt: string;
  seo: Pick<SeoSnapshot, 'takenAt' | 'rankings' | 'ai' | 'targets'> | null;
  listings: Pick<ListingsSnapshot, 'takenAt' | 'competitors'> | null;
  rivals: { domain: string; name: string }[];
  topN: number;
  /** Site check results by domain; a missing domain means the site wasn't checked. */
  pages?: Map<string, WatchedPage[]>;
}

/** Which competitors to watch: the named rivals, then the tracked competitors that show up most in the latest rank
 *  checks' top 10 (directories left out). */
export function watchList(inputs: Pick<MonthInputs, 'seo' | 'rivals' | 'topN'>): { domain: string; name: string; named: boolean }[] {
  const out = new Map<string, { domain: string; name: string; named: boolean }>();
  for (const r of inputs.rivals) out.set(normDomain(r.domain), { domain: normDomain(r.domain), name: r.name, named: true });
  const directories = new Set((inputs.seo?.targets.directories ?? []).map(normDomain));
  const latest = (inputs.seo?.rankings ?? []).reduce((m, r) => (r.date > m ? r.date : m), '');
  const appearances = new Map<string, number>();
  for (const r of inputs.seo?.rankings ?? []) {
    if (r.date !== latest || r.device === 'mobile') continue;
    for (const d of new Set((r.results ?? []).filter((x) => x.position <= 10).map((x) => normDomain(x.domain)))) appearances.set(d, (appearances.get(d) ?? 0) + 1);
  }
  const seen = (d: string) => appearances.get(normDomain(d)) ?? 0;
  const found = (inputs.seo?.targets.competitors ?? []).filter((c) => !c.own && !directories.has(normDomain(c.domain)))
    .sort((a, b) => seen(b.domain) - seen(a.domain) || a.domain.localeCompare(b.domain));
  for (const c of found) {
    if (out.size >= inputs.rivals.length + inputs.topN) break;
    const d = normDomain(c.domain);
    if (!out.has(d)) out.set(d, { domain: d, name: c.name, named: false });
  }
  return [...out.values()];
}

export function buildMonth(inputs: MonthInputs): WatchMonth {
  const { seo, listings } = inputs;
  const rankDates = (seo?.rankings ?? []).map((r) => r.date).sort();
  const latest = rankDates.at(-1);
  const rows = latest ? seo!.rankings.filter((r) => r.date === latest) : [];
  const haveResults = rows.length > 0 && rows.every((r) => Array.isArray(r.results));
  const top10 = rows.map((r) => ({ arr: r.position != null && r.position <= 10, domains: new Set((r.results ?? []).filter((x) => x.position <= 10).map((x) => normDomain(x.domain))) }));
  const answers = (seo?.ai ?? []).filter((a) => a.date.startsWith(inputs.month) && a.answered);

  const competitors: WatchedCompetitor[] = watchList(inputs).map(({ domain, name, named }) => {
    const hits = haveResults ? top10.filter((r) => r.domains.has(domain)) : null;
    const maps = (listings?.competitors ?? []).filter((c) => hostOf(c.website) === domain);
    const best = maps.sort((a, b) => (b.reviewCount ?? -1) - (a.reviewCount ?? -1))[0];
    return {
      domain, name, named,
      searches: hits ? hits.length : null,
      overlap: hits ? hits.filter((r) => r.arr).length : null,
      trackedSearches: haveResults ? rows.length : null,
      aiMentions: answers.length ? answers.filter((a) => a.competitorsMentioned.map(normDomain).includes(domain)).length : null,
      aiAnswered: answers.length || null,
      rating: best?.rating ?? null,
      reviews: best?.reviewCount ?? null,
      adLibraryUrl: adLibraryUrl(name),
      pages: inputs.pages?.get(domain) ?? null
    };
  });
  return { month: inputs.month, takenAt: inputs.takenAt, sources: { seoTakenAt: seo?.takenAt ?? null, listingsTakenAt: listings?.takenAt ?? null }, competitors };
}

/** Add or replace a month; months stay in order and only the newest `keep` are kept. */
export function upsertMonth(snapshot: CompetitorWatchSnapshot | null, month: WatchMonth, keep: number): CompetitorWatchSnapshot {
  const months = [...(snapshot?.months ?? []).filter((m) => m.month !== month.month), month].sort((a, b) => a.month.localeCompare(b.month));
  return { version: 1, months: months.slice(-keep) };
}

const fmtRating = (r: number | null) => (r == null ? '—' : r.toFixed(1));

/** What changed from `prev` to `cur`, competitor by competitor. Small moves are left out: searches ±2, reviews +5,
 *  rating ±0.1. */
export function whatChanged(prev: WatchMonth, cur: WatchMonth): WatchChange[] {
  const out: WatchChange[] = [];
  const before = new Map(prev.competitors.map((c) => [c.domain, c]));
  const now = new Set(cur.competitors.map((c) => c.domain));
  for (const c of cur.competitors) {
    const add = (kind: WatchChange['kind'], text: string) => out.push({ domain: c.domain, name: c.name, kind, text });
    const p = before.get(c.domain);
    if (!p) {
      add('new', c.named ? 'Added as a named rival.' : `Newly watched: in ${c.searches ?? '—'} of ${c.trackedSearches ?? '—'} tracked searches.`);
      continue;
    }
    if (c.searches != null && p.searches != null && Math.abs(c.searches - p.searches) >= 2)
      add('searches', `In ${c.searches} of ${c.trackedSearches} tracked searches (was ${p.searches} of ${p.trackedSearches}); ${c.overlap} alongside ARR.`);
    if (c.aiMentions != null && p.aiMentions != null && c.aiMentions !== p.aiMentions)
      add('ai', `Named in ${c.aiMentions} of ${c.aiAnswered} AI answers (was ${p.aiMentions} of ${p.aiAnswered}).`);
    if (c.reviews != null && p.reviews != null && c.reviews - p.reviews >= 5)
      add('reviews', `+${c.reviews - p.reviews} Google reviews (${c.reviews} total).`);
    if (c.rating != null && p.rating != null && Math.abs(c.rating - p.rating) >= 0.1)
      add('rating', `Google rating ${fmtRating(c.rating)} (was ${fmtRating(p.rating)}).`);
    if (c.pages && p.pages) {
      const old = new Map(p.pages.map((x) => [x.url, x]));
      for (const page of c.pages) {
        const o = old.get(page.url);
        if (!o) add('site', `New page found: ${page.url}`);
        else if (page.hash && o.hash && page.hash !== o.hash) add('site', `Page changed: ${page.url}`);
        const was = new Set(o?.offers ?? []);
        const added = page.offers.filter((x) => !was.has(x));
        if (o && added.length) add('offers', `New offer text on ${page.url}: ${added.slice(0, 3).map((x) => `“${x}”`).join('; ')}`);
      }
      for (const o of p.pages) if (!c.pages.some((x) => x.url === o.url)) add('site', `Page no longer found: ${o.url}`);
    }
  }
  for (const p of prev.competitors) if (!now.has(p.domain)) out.push({ domain: p.domain, name: p.name, kind: 'gone', text: 'No longer in the watch list (dropped out of the most visible competitors).' });
  return out;
}

/* ---- Site check helpers (used by the refresh script; pure, so they're tested here). ---- */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
const decode = (s: string) => s.replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e.toLowerCase()] ?? (e.startsWith('#') ? String.fromCodePoint(Number(e.slice(1))) : m));

/** The visible text of a page, one block per line. */
export function visibleLines(html: string): string[] {
  return decode(html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?(p|div|li|br|h[1-6]|tr|td|section|article|header|footer|span|a|button)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

export const pageTitle = (html: string) => { const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i); return m ? decode(m[1]!.replace(/\s+/g, ' ').trim()).slice(0, 160) || null : null; };
export const textHash = (lines: string[]) => createHash('sha256').update(lines.join('\n')).digest('hex');

const OFFER = /\$\s?\d|\d+\s?%\s?off|financing|coupon|rebate|special offer|\bsave\b|\bfree\b|\bdiscount|\bpromo/i;
/** Lines that read like offers or prices. */
export const offerLines = (lines: string[]) => [...new Set(lines.filter((l) => l.length >= 8 && l.length <= 160 && OFFER.test(l)))].slice(0, 12);

const OFFER_LINK = /(offer|special|coupon|promo|pricing|price|financ|deal|rebate)/i;
/** Up to `limit` same-site links that look like offer or pricing pages. */
export function offerLinks(html: string, base: string, limit = 3): string[] {
  const host = hostOf(base);
  const out = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u: URL;
    try { u = new URL(m[1]!, base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || hostOf(u.href) !== host) continue;
    if (!OFFER_LINK.test(u.pathname) && !OFFER_LINK.test(m[2]!.replace(/<[^>]+>/g, ''))) continue;
    u.search = ''; u.hash = '';
    out.add(u.href);
    if (out.size >= limit) break;
  }
  return [...out];
}

/** One page's watch record from its HTML. */
export function watchedPage(url: string, html: string): WatchedPage {
  const lines = visibleLines(html);
  return { url, title: pageTitle(html), hash: textHash(lines), offers: offerLines(lines), error: null };
}
