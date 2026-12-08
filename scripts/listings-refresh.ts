/* Reviews and listings refresh (growth module 3): reads ARR's public listings and recent Google reviews through
 * SerpApi, plus the top Google Maps competitors near each location, into .listings/snapshot.json. Read-only: it never
 * edits a listing or replies to a review. The search count is fixed up front and checked against the SerpApi Free
 * plan before any search runs. Publish with `npm run snapshot -- push listings <environment>`.
 *
 *   npm run listings:refresh -- --dry-run   # the plan and search count, no calls
 *   npm run listings:refresh                # needs SERPAPI_API_KEY (ARR's Secrets Manager entry)
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { BUSINESS_LOCATIONS, LISTING_QUERIES, OWN_NAMES } from '../src/data/seo/business-locations.ts';
import type { Listing, ListingsSnapshot, RatingPoint, Review } from '../src/domain/listings.ts';
import { bingListings, claimListings, competitorsFrom, googleListing, googlePlaces, googleReviews, isOwn, locationFor, yelpListings } from '../src/lib/seo/listings-collect.ts';
import { checkFreePlan, readSerpApiQuota, serpApi, serpApiQuotaChange } from '../src/lib/seo/serpapi.ts';

const FILE = '.listings/snapshot.json';
/** Per location: Google Maps place, Google reviews, Yelp, Bing Maps, Google Maps competitors. */
const PER_LOCATION = 5;
const HISTORY_DAYS = 400;

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--dry-run')) throw new Error('Usage: node scripts/listings-refresh.ts [--dry-run]');
  const cap = BUSINESS_LOCATIONS.length * PER_LOCATION;
  console.log(`Listings refresh: ${BUSINESS_LOCATIONS.length} locations × ${PER_LOCATION} SerpApi searches (Google Maps place and reviews, Yelp, Bing Maps, Maps competitors). Up to ${cap} searches.`);
  if (args.length) return;

  const key = process.env.SERPAPI_API_KEY?.trim();
  if (!key) throw new Error('Set SERPAPI_API_KEY using ARR’s Secrets Manager entry.');
  const api = serpApi(key);
  const account = await api.account();
  const before = readSerpApiQuota(account);
  checkFreePlan(account, cap);

  let used = 0;
  const search = (engine: Parameters<typeof api.raw>[0], params: Record<string, string>) => {
    if (used >= cap) throw new Error(`Stopped at the ${cap}-search cap.`);
    used++;
    return api.raw(engine, params);
  };

  try {
    const takenAt = new Date().toISOString();
    let listings: Listing[] = [];
    const reviews: Review[] = [];
    const competitors: ListingsSnapshot['competitors'] = [];

    for (const loc of BUSINESS_LOCATIONS) {
      const q = LISTING_QUERIES[loc.id]!;
      const own = (name: string | null, phone: string | null) => isOwn(name, phone, OWN_NAMES, BUSINESS_LOCATIONS);

      const maps = await search('google_maps', { type: 'search', q, hl: 'en', gl: 'us' });
      const places = googlePlaces(maps).map((p) => googleListing(p, loc.id, takenAt)).filter((l) => own(l.name, l.phone));
      for (const l of places) listings.push({ ...l, locationId: locationFor(l.address, loc, BUSINESS_LOCATIONS).id });

      const main = places.find((l) => locationFor(l.address, loc, BUSINESS_LOCATIONS).id === loc.id);
      if (main?.externalId) {
        const res = await search('google_maps_reviews', { data_id: main.externalId, sort_by: 'newestFirst', hl: 'en' });
        reviews.push(...googleReviews(res, loc.id));
      }

      const yelp = await search('yelp', { find_desc: loc.name, find_loc: `${loc.city}, ${loc.state}` });
      for (const l of yelpListings(yelp, takenAt).filter((l) => own(l.name, l.phone))) listings.push({ ...l, locationId: loc.id });

      const bing = await search('bing_maps', { q });
      for (const l of bingListings(bing, takenAt).filter((l) => own(l.name, l.phone))) listings.push({ ...l, locationId: locationFor(l.address, loc, BUSINESS_LOCATIONS).id });

      const rivals = await search('google_maps', { type: 'search', q: `HVAC contractor ${loc.city} ${loc.state}`, hl: 'en', gl: 'us' });
      competitors.push(...competitorsFrom(rivals, loc.id, OWN_NAMES, BUSINESS_LOCATIONS));
    }

    listings = claimListings(listings);

    // Keep the rating history across refreshes: today's readings replace any earlier ones from the same day.
    const previous = await readFile(FILE, 'utf8').then((raw) => JSON.parse(raw) as ListingsSnapshot).catch(() => null);
    const date = takenAt.slice(0, 10);
    const today: RatingPoint[] = listings.filter((l) => l.rating != null || l.reviewCount != null)
      .filter((l, i, all) => all.findIndex((x) => x.locationId === l.locationId && x.directory === l.directory) === i)
      .map((l) => ({ date, locationId: l.locationId, directory: l.directory, rating: l.rating, reviewCount: l.reviewCount }));
    const cutoff = new Date(Date.parse(takenAt) - HISTORY_DAYS * 86_400_000).toISOString().slice(0, 10);
    const history = [...(previous?.history ?? []).filter((p) => p.date !== date && p.date >= cutoff), ...today];

    const snapshot: ListingsSnapshot = { version: 1, takenAt, listings, reviews, history, competitors, cost: { provider: 'serpapi', searches: used, plan: 'free' } };
    await mkdir('.listings', { recursive: true });
    const tmp = `${FILE}.${process.pid}`;
    await writeFile(tmp, JSON.stringify(snapshot));
    await rename(tmp, FILE);
    console.log(`Wrote ${listings.length} listings, ${reviews.length} reviews and ${competitors.length} competitors from ${used} searches to ${FILE}.`);
  } finally {
    const after = await api.account().then(readSerpApiQuota).catch(() => null);
    console.log('SerpApi quota after refresh', JSON.stringify({ quota: after, searchesUsed: after && serpApiQuotaChange(before, after) }));
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Listings refresh failed.');
  process.exitCode = 1;
});
