import { WEEKDAYS, type BusinessLocation, type Competitor, type Directory, type Hours, type Listing, type ListingField, type ListingsSnapshot, type RatingPoint, type Review } from '../../domain/listings.ts';

/* Reviews and listings health checks (growth module 3). Pure functions over a ListingsSnapshot and the canonical
 * records. No score: every flag names the field, the canonical value and what the directory shows. */

export type FieldStatus = 'match' | 'mismatch' | 'missing' | 'not-read' | 'no-canonical';

export interface FieldCheck {
  field: ListingField;
  status: FieldStatus;
  canonical: string | null;
  listed: string | null;
  /** The canonical value is still waiting on Jason's confirmation. */
  unconfirmed: boolean;
}

/* ── Normalisers: compare what a listing means, not how it's typed ─────────────────────────────────────────────── */

export const phoneDigits = (s: string | null | undefined) => {
  const d = (s ?? '').replace(/\D/g, '');
  return d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
};

const WORDS: Record<string, string> = {
  st: 'street', ave: 'avenue', av: 'avenue', rd: 'road', ct: 'court', dr: 'drive', ln: 'lane', blvd: 'boulevard', pkwy: 'parkway', hwy: 'highway',
  w: 'west', e: 'east', n: 'north', s: 'south', ste: 'suite', il: 'illinois'
};
const words = (s: string) => s.toLowerCase().replace(/[.,#]/g, ' ').split(/\s+/).filter(Boolean).map((w) => WORDS[w] ?? w);
export const normStreet = (s: string) => words(s).join(' ');

/** True when a directory's address names the canonical street and, if it shows a ZIP, the canonical ZIP. */
export function sameAddress(loc: BusinessLocation, listed: string): boolean {
  const text = ` ${normStreet(listed)} `;
  if (!text.includes(` ${normStreet(loc.street)} `)) return false;
  const zip = listed.match(/\b(?:il|illinois)\.?,? +(\d{5})\b/i)?.[1];
  return !zip || zip === loc.zip;
}

export const normName = (s: string) => s.toLowerCase().replace(/&|\+/g, ' and ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

export function siteHost(s: string | null | undefined): string | null {
  try {
    return new URL(s ?? '').hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** "7 AM–7 PM", "7:00 am - 7:00 pm", "Open 24 hours", "Closed" → a comparable form; anything else, lower case. */
export function normHours(s: string): string {
  const t = s.toLowerCase().replace(/\s+/g, ' ').trim();
  if (/closed/.test(t)) return 'closed';
  if (/24 ?hours|open 24/.test(t)) return '24h';
  const m = t.match(/^(\d{1,2})(?::(\d{2}))? ?(am|pm)? ?[–—-] ?(\d{1,2})(?::(\d{2}))? ?(am|pm)$/);
  if (!m) return t;
  const clock = (h: string, min: string | undefined, ap: string) => {
    const hh = (Number(h) % 12) + (ap === 'pm' ? 12 : 0);
    return `${String(hh).padStart(2, '0')}:${min ?? '00'}`;
  };
  return `${clock(m[1]!, m[2], m[3] ?? m[6]!)}-${clock(m[4]!, m[5], m[6]!)}`;
}

const hoursText = (h: Hours) => WEEKDAYS.filter((d) => h[d]).map((d) => `${d.slice(0, 3)} ${h[d]}`).join(', ');

const canonicalAddress = (loc: BusinessLocation) => `${loc.street}, ${loc.city}, ${loc.state} ${loc.zip}`;

/* ── Field checks ──────────────────────────────────────────────────────────────────────────────────────────────── */

export function checkField(loc: BusinessLocation, l: Listing, field: ListingField): FieldCheck {
  const unconfirmed = loc.unconfirmed.includes(field);
  const out = (status: FieldStatus, canonical: string | null, listed: string | null): FieldCheck => ({ field, status, canonical, listed, unconfirmed });
  if (l.unread?.includes(field)) return out('not-read', null, null);
  switch (field) {
    case 'name':
      return !l.name ? out('missing', loc.name, null) : out(normName(l.name) === normName(loc.name) ? 'match' : 'mismatch', loc.name, l.name);
    case 'address':
      return !l.address ? out('missing', canonicalAddress(loc), null) : out(sameAddress(loc, l.address) ? 'match' : 'mismatch', canonicalAddress(loc), l.address);
    case 'phone':
      if (!loc.phone) return out('no-canonical', null, l.phone);
      return !l.phone ? out('missing', loc.phone, null) : out(phoneDigits(l.phone) === phoneDigits(loc.phone) ? 'match' : 'mismatch', loc.phone, l.phone);
    case 'website':
      return !l.website ? out('missing', loc.website, null) : out(siteHost(l.website) === siteHost(loc.website) ? 'match' : 'mismatch', loc.website, l.website);
    case 'hours': {
      if (!loc.hours) return out('no-canonical', null, l.hours ? hoursText(l.hours) : null);
      if (!l.hours) return out('not-read', hoursText(loc.hours), null);
      const same = WEEKDAYS.every((d) => !loc.hours![d] || (l.hours![d] != null && normHours(l.hours![d]!) === normHours(loc.hours![d]!)));
      return out(same ? 'match' : 'mismatch', hoursText(loc.hours), hoursText(l.hours));
    }
    case 'category': {
      const primary = loc.directoryCategories?.[l.directory] ?? loc.categories[0] ?? null;
      if (!primary) return out('no-canonical', null, l.categories?.join(', ') ?? null);
      if (!l.categories) return out('not-read', primary, null);
      // Google lists the primary category first, and only the primary counts; other directories just need to carry it.
      const hit = l.directory === 'google' ? normName(l.categories[0] ?? '') === normName(primary) : l.categories.some((c) => normName(c) === normName(primary));
      return out(hit ? 'match' : 'mismatch', primary, (l.directory === 'google' ? l.categories[0] : l.categories.join(', ')) || null);
    }
  }
}

/* ── Flags ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

export type FlagKind = 'mismatch' | 'missing-field' | 'duplicate' | 'no-listing' | 'unreplied';
export interface Flag { locationId: string; directory: Directory; kind: FlagKind; text: string }

export interface DirectoryRow { directory: Directory; listings: Listing[]; checks: FieldCheck[] }

const FIELD_LABEL: Record<ListingField, string> = { name: 'Name', address: 'Address', phone: 'Phone', website: 'Website', hours: 'Hours', category: 'Primary category' };

/** Snapshot listings plus hand checks for any location and directory the refresh didn't read. */
export function withManual(listings: Listing[], manual: Listing[]): Listing[] {
  const read = new Set(listings.map((l) => `${l.locationId}|${l.directory}`));
  return [...listings, ...manual.filter((m) => !read.has(`${m.locationId}|${m.directory}`))];
}

/** Per location and directory: the listings found and, for the first (the one the directory ranks first), each field check. */
export function directoryRows(loc: BusinessLocation, listings: Listing[], directories: Directory[]): DirectoryRow[] {
  return directories.map((directory) => {
    const found = listings.filter((l) => l.locationId === loc.id && l.directory === directory);
    const main = found[0];
    return { directory, listings: found, checks: main ? (['name', 'address', 'phone', 'website', 'hours', 'category'] as const).map((f) => checkField(loc, main, f)) : [] };
  });
}

export function listingFlags(loc: BusinessLocation, rows: DirectoryRow[], dirLabel: (d: Directory) => string): Flag[] {
  const flags: Flag[] = [];
  for (const r of rows) {
    const where = dirLabel(r.directory);
    if (r.listings.length === 0) { flags.push({ locationId: loc.id, directory: r.directory, kind: 'no-listing', text: `No ${where} listing found for ${loc.label}` }); continue; }
    const ids = new Set(r.listings.map((l) => l.externalId ?? l.url ?? l.name));
    if (ids.size > 1) flags.push({ locationId: loc.id, directory: r.directory, kind: 'duplicate', text: `${ids.size} ${where} listings for ${loc.label}: ${r.listings.map((l) => l.name ?? 'unnamed').join('; ')}` });
    for (const c of r.checks) {
      const note = c.unconfirmed ? ' (canonical value not yet confirmed)' : '';
      if (c.status === 'mismatch') flags.push({ locationId: loc.id, directory: r.directory, kind: 'mismatch', text: `${FIELD_LABEL[c.field]} on ${where} is “${c.listed}”, canonical is “${c.canonical}”${note}` });
      if (c.status === 'missing') flags.push({ locationId: loc.id, directory: r.directory, kind: 'missing-field', text: `${FIELD_LABEL[c.field]} missing on ${where}; canonical is “${c.canonical}”${note}` });
    }
  }
  return flags;
}

/* ── Reviews ───────────────────────────────────────────────────────────────────────────────────────────────────── */

const HOUR = 3_600_000;

/** Reviews published in the 7 days before `asOf`. */
export function newReviews(reviews: Review[], asOf: string): Review[] {
  const end = Date.parse(asOf);
  return reviews.filter((r) => { const t = Date.parse(r.publishedAt); return t <= end && end - t < 7 * 24 * HOUR; });
}

/** Reviews with no reply more than `hours` after they were published, oldest first. */
export function unreplied(reviews: Review[], asOf: string, hours = 48): Review[] {
  const end = Date.parse(asOf);
  return reviews.filter((r) => !r.repliedAt && end - Date.parse(r.publishedAt) > hours * HOUR).sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
}

export interface Trend { from: RatingPoint; to: RatingPoint; ratingChange: number | null; countChange: number | null; days: number }

/** Rating and review-count change between the oldest point within `days` of the newest and the newest. */
export function ratingTrend(history: RatingPoint[], locationId: string, directory: Directory, days: number): Trend | null {
  const pts = history.filter((p) => p.locationId === locationId && p.directory === directory).sort((a, b) => a.date.localeCompare(b.date));
  const to = pts.at(-1);
  if (!to) return null;
  const since = Date.parse(`${to.date}T00:00:00Z`) - days * 24 * HOUR;
  const from = pts.find((p) => Date.parse(`${p.date}T00:00:00Z`) >= since) ?? to;
  const diff = (a: number | null, b: number | null) => (a == null || b == null ? null : Math.round((b - a) * 100) / 100);
  return { from, to, ratingChange: diff(from.rating, to.rating), countChange: diff(from.reviewCount, to.reviewCount), days: Math.round((Date.parse(to.date) - Date.parse(from.date)) / (24 * HOUR)) };
}

export interface CompetitorGap { competitor: Competitor; ratingGap: number | null; countGap: number | null }

/** The top `n` competitors in Google's order, each against ARR's Google listing (ARR minus competitor). */
export function competitorGaps(own: Listing | undefined, competitors: Competitor[], locationId: string, n = 5): CompetitorGap[] {
  return competitors.filter((c) => c.locationId === locationId).sort((a, b) => a.position - b.position).slice(0, n).map((c) => ({
    competitor: c,
    ratingGap: own?.rating != null && c.rating != null ? Math.round((own.rating - c.rating) * 10) / 10 : null,
    countGap: own?.reviewCount != null && c.reviewCount != null ? own.reviewCount - c.reviewCount : null
  }));
}

/** Everything the page shows for one location. */
export function locationReport(loc: BusinessLocation, snap: ListingsSnapshot, listings: Listing[], directories: Directory[], dirLabel: (d: Directory) => string) {
  const rows = directoryRows(loc, listings, directories);
  const reviews = snap.reviews.filter((r) => r.locationId === loc.id);
  const late = unreplied(reviews, snap.takenAt);
  const flags = [
    ...listingFlags(loc, rows, dirLabel),
    ...late.map((r): Flag => ({ locationId: loc.id, directory: r.directory, kind: 'unreplied', text: `${r.rating}-star ${dirLabel(r.directory)} review from ${r.publishedAt.slice(0, 10)} has no reply after 48 hours` }))
  ];
  const google = rows.find((r) => r.directory === 'google')?.listings[0];
  return {
    loc, rows, flags, late,
    fresh: newReviews(reviews, snap.takenAt),
    trend: ratingTrend(snap.history, loc.id, 'google', 90),
    gaps: competitorGaps(google, snap.competitors, loc.id),
    google
  };
}
