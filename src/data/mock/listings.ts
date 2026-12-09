/* Synthetic listings snapshot for local development. Ratings, counts, reviews and competitor names are invented;
 * the Orland Park Google listing carries a different name and phone on purpose, the known mismatch the page must flag. */
import type { Competitor, Listing, ListingsSnapshot, RatingPoint, Review } from '../../domain/listings.ts';
import { rng } from '../../lib/rng.ts';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const site = 'https://www.alwaysreadyrepair.com/';
const weekday = { monday: '7 AM–7 PM', tuesday: '7 AM–7 PM', wednesday: '7 AM–7 PM', thursday: '7 AM–7 PM', friday: '7 AM–7 PM', saturday: '8 AM–4 PM', sunday: 'Closed' };

export function buildMockListingsSnapshot(now: Date): ListingsSnapshot {
  const seeded = rng(31), r = () => seeded.next();
  const takenAt = new Date(Math.floor(now.getTime() / HOUR) * HOUR - 2 * HOUR).toISOString();
  const at = (daysAgo: number) => new Date(Date.parse(takenAt) - daysAgo * DAY).toISOString();
  const base = { method: 'serpapi' as const, checkedAt: takenAt };

  const listings: Listing[] = [
    { ...base, locationId: 'palos-park', directory: 'google', externalId: 'mock-g-pp', url: null, name: 'Always Ready Repair', address: '8755 W 131st St, Palos Park, IL 60464', phone: '(708) 671-0813', website: site, hours: weekday, categories: ['HVAC contractor', 'Furnace repair service'], rating: 4.8, reviewCount: 412 },
    { ...base, locationId: 'palos-park', directory: 'yelp', externalId: 'mock-y-pp', url: null, name: 'Always Ready Repair', address: '8755 West 131st Street, Palos Park, IL 60464', phone: '+1 708-671-0813', website: null, hours: null, categories: ['Heating & Air Conditioning/HVAC'], rating: 4.5, reviewCount: 38 },
    { ...base, locationId: 'palos-park', directory: 'bing', externalId: 'mock-b-pp', url: null, name: 'Always Ready Repair', address: '8755 W 131st St, Palos Park, IL 60464', phone: '7086710813', website: 'http://alwaysreadyrepair.com', hours: weekday, categories: ['HVAC Contractors'], rating: null, reviewCount: null },
    { ...base, locationId: 'orland-park', directory: 'google', externalId: 'mock-g-op', url: null, name: 'ARR Heating + Cooling', address: '15507 S 70th Ct, Orland Park, IL 60462', phone: '(708) 555-0142', website: site, hours: weekday, categories: ['HVAC contractor'], rating: 4.9, reviewCount: 167 },
    { ...base, locationId: 'orland-park', directory: 'bing', externalId: 'mock-b-op-1', url: null, name: 'Always Ready Repair', address: '15507 S 70th Ct, Orland Park, IL 60462', phone: '(708) 671-0813', website: site, hours: null, categories: null, rating: null, reviewCount: null },
    { ...base, locationId: 'orland-park', directory: 'bing', externalId: 'mock-b-op-2', url: null, name: 'Always Ready Heating', address: '15513 S 70th Ct, Orland Park, IL 60462', phone: '(708) 671-0813', website: null, hours: null, categories: null, rating: null, reviewCount: null }
  ];

  const reviews: Review[] = [];
  for (const [locationId, n] of [['palos-park', 14], ['orland-park', 8]] as const) {
    for (let i = 0; i < n; i++) {
      const ago = r() * 30;
      const rating = r() < 0.85 ? 5 : r() < 0.5 ? 4 : 2;
      const replied = ago > 4 && r() < 0.85;
      reviews.push({ locationId, directory: 'google', id: `mock-${locationId}-${i}`, rating, publishedAt: at(ago), repliedAt: replied ? at(ago - 0.8) : null, url: null });
    }
  }

  const history: RatingPoint[] = [];
  for (let w = 13; w >= 0; w--) {
    const date = at(w * 7).slice(0, 10);
    history.push({ date, locationId: 'palos-park', directory: 'google', rating: Math.round((4.7 + (13 - w) * 0.008) * 10) / 10, reviewCount: 412 - w * 3 });
    history.push({ date, locationId: 'orland-park', directory: 'google', rating: 4.9, reviewCount: 167 - w * 2 });
    history.push({ date, locationId: 'palos-park', directory: 'yelp', rating: 4.5, reviewCount: 38 - Math.floor(w / 5) });
  }

  const names = ['Northfield Comfort (mock)', 'Prairie Air Co. (mock)', 'Blue Flame Heating (mock)', 'Cedar HVAC Pros (mock)', 'Lakeside Mechanical (mock)', 'Summit Climate (mock)'];
  const competitors: Competitor[] = (['palos-park', 'orland-park'] as const).flatMap((locationId) =>
    names.map((name, i) => ({ locationId, position: i + 1, name, rating: Math.round((4.3 + r() * 0.7) * 10) / 10, reviewCount: Math.round(60 + r() * 900), website: null })));

  return { version: 1, takenAt, listings, reviews, history, competitors, cost: { provider: 'serpapi', searches: 0, plan: null } };
}
