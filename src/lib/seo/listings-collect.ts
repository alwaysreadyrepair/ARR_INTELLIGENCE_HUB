import { WEEKDAYS, type BusinessLocation, type Competitor, type Directory, type Hours, type Listing, type ListingField, type Review, type Weekday } from '../../domain/listings.ts';
import { phoneDigits, sameAddress } from './listings.ts';

/* Parsers from SerpApi's public listing results (Google Maps, Google Maps reviews, Yelp, Bing Maps) to the listings
 * model. Every field is checked: anything missing or the wrong type becomes null, never a guess. */

type Json = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const numOr = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const arr = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === 'object') : []);
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null);

/** Google's `operating_hours` ({ monday: "7 AM–7 PM" }) or `hours` ([{ monday: "…" }]). */
function hoursOf(place: Json): Hours | null {
  const out: Hours = {};
  const add = (o: Json | null) => { for (const d of WEEKDAYS) { const v = str(o?.[d]); if (v) out[d as Weekday] = v; } };
  add(obj(place.operating_hours));
  for (const h of arr(place.hours)) add(h);
  return Object.keys(out).length ? out : null;
}

/** Does this result belong to ARR? By name, or by one of ARR's canonical phone numbers. */
export function isOwn(name: string | null, phone: string | null, ownNames: string[], locations: BusinessLocation[]): boolean {
  const n = (name ?? '').toLowerCase();
  const p = phoneDigits(phone);
  return ownNames.some((o) => n.includes(o)) || (!!p && locations.some((l) => l.phone && phoneDigits(l.phone) === p));
}

/** Which location a listing is for: the one whose street it names, else the location the search was for. */
export const locationFor = (address: string | null, searched: BusinessLocation, all: BusinessLocation[]) =>
  (address && all.find((l) => sameAddress(l, address))) || searched;

/** Google Maps search: the exact `place_results` when Google picked one, otherwise each `local_results` row. */
export function googlePlaces(res: Json): Json[] {
  const place = obj(res.place_results);
  return place ? [place] : arr(res.local_results);
}

export function googleListing(place: Json, locationId: string, checkedAt: string): Listing {
  // Google's category comes as `type` (a string, or a list with the primary first) and sometimes `types`.
  const list = (v: unknown) => (Array.isArray(v) ? v.map(str).filter((t): t is string => !!t) : str(v) ? [str(v)!] : []);
  const types = [...new Set([...list(place.type), ...list(place.types)])];
  const placeId = str(place.place_id);
  return {
    locationId, directory: 'google', externalId: str(place.data_id) ?? placeId,
    url: placeId ? `https://www.google.com/maps/place/?q=place_id:${placeId}` : null,
    name: str(place.title), address: str(place.address), phone: str(place.phone), website: str(place.website),
    hours: hoursOf(place), categories: types.length ? types : null,
    rating: numOr(place.rating), reviewCount: numOr(place.reviews), method: 'serpapi', checkedAt
  };
}

/** Google Maps reviews: date, stars and whether the owner replied. No reviewer name or text is kept. */
export function googleReviews(res: Json, locationId: string): Review[] {
  return arr(res.reviews).flatMap((r) => {
    const id = str(r.review_id), rating = numOr(r.rating), at = str(r.iso_date);
    if (!id || rating == null || !at || !Number.isFinite(Date.parse(at))) return [];
    const reply = obj(r.response);
    return [{ locationId, directory: 'google' as Directory, id, rating, publishedAt: new Date(at).toISOString(), // A reply without a date still counts as answered; its time is taken as the review's own.
      repliedAt: reply && str(reply.iso_date) ? new Date(str(reply.iso_date)!).toISOString() : reply ? new Date(at).toISOString() : null, url: str(r.link) }];
  });
}

/** Yelp search rows. Yelp's search results carry no street address, website or hours, so those are not read here. */
export function yelpListings(res: Json, checkedAt: string): (Omit<Listing, 'locationId'>)[] {
  return arr(res.organic_results).map((r) => ({
    directory: 'yelp', externalId: Array.isArray(r.place_ids) ? str(r.place_ids[0]) : str(r.link), url: str(r.link),
    name: str(r.title), address: null, phone: str(r.phone), website: null, hours: null,
    categories: arr(r.categories).map((c) => str(c.title)).filter((t): t is string => !!t),
    rating: numOr(r.rating), reviewCount: numOr(r.reviews), method: 'serpapi', checkedAt, unread: ['address', 'website', 'hours'] as ListingField[]
  }));
}

/** Bing Maps: `place_results` for an exact match, otherwise `local_results`. */
export function bingListings(res: Json, checkedAt: string): (Omit<Listing, 'locationId'>)[] {
  const place = obj(res.place_results);
  const rows = place ? [place] : arr(res.local_results);
  return rows.map((r) => ({
    directory: 'bing', externalId: str(r.place_id) ?? str(r.data_cid) ?? str(r.link), url: str(r.link),
    name: str(r.title), address: str(r.address), phone: str(r.phone), website: str(r.website), hours: hoursOf(r),
    categories: str(r.type) ? [str(r.type)!] : null, rating: numOr(r.rating), reviewCount: numOr(r.reviews), method: 'serpapi', checkedAt
  }));
}

/** One listing per location, directory and directory id. A search for one location can return another location's
 *  listing (Yelp results carry no address), so the first location to find a listing keeps it. */
export function claimListings(listings: Listing[]): Listing[] {
  const seen = new Set<string>();
  return listings.filter((l) => {
    const key = `${l.directory}|${l.externalId ?? l.url ?? `${l.locationId}|${l.name}`}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Competitors from a Google Maps HVAC search: everyone but ARR, renumbered in Google's order. */
export function competitorsFrom(res: Json, locationId: string, ownNames: string[], locations: BusinessLocation[]): Competitor[] {
  return arr(res.local_results)
    .filter((r) => str(r.title) && !isOwn(str(r.title), str(r.phone), ownNames, locations))
    .map((r, i) => ({ locationId, position: i + 1, name: str(r.title)!, rating: numOr(r.rating), reviewCount: numOr(r.reviews), website: str(r.website) }));
}
