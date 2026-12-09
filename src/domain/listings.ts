/* Reviews and listings health (growth module 3, replaces Yext): what each directory publicly says about ARR's two
 * locations, checked against the canonical record in src/data/seo/business-locations.ts. A separate data family from
 * SEO rankings. Collected by `npm run listings:refresh` into one `ListingsSnapshot`; the Hub only reads directories
 * and never edits a listing or replies to a review. Podium still sends review requests. */

import type { ISODate, ISODateTime } from './types.ts';

export type Directory = 'google' | 'yelp' | 'bing' | 'apple';
export const DIRECTORIES: { id: Directory; label: string }[] = [
  { id: 'google', label: 'Google Business Profile' },
  { id: 'yelp', label: 'Yelp' },
  { id: 'bing', label: 'Bing Places' },
  { id: 'apple', label: 'Apple Business Connect' }
];

export type Weekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
export const WEEKDAYS: Weekday[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

/** Hours as the directory or the canonical record states them, one entry per day, e.g. "7 AM–7 PM", "Closed",
 *  "Open 24 hours". */
export type Hours = Partial<Record<Weekday, string>>;

/** The record every directory should match. A field Jason hasn't confirmed is listed in `unconfirmed`. */
export interface BusinessLocation {
  id: string;
  label: string;
  name: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  phone: string | null;
  website: string;
  hours: Hours | null;
  /** Primary category first, in Google's terms. */
  categories: string[];
  /** The same primary category in another directory's own taxonomy, e.g. Yelp's "Heating & Air Conditioning/HVAC". */
  directoryCategories?: Partial<Record<Directory, string>>;
  unconfirmed: ListingField[];
}

export type ListingField = 'name' | 'address' | 'phone' | 'website' | 'hours' | 'category';
export const LISTING_FIELDS: ListingField[] = ['name', 'address', 'phone', 'website', 'hours', 'category'];

/** One public listing as a directory shows it. Null means the directory didn't publish that field. */
export interface Listing {
  locationId: string;
  directory: Directory;
  /** The directory's own id (Google data_id, Yelp place id, …), used to spot duplicates. */
  externalId: string | null;
  url: string | null;
  name: string | null;
  address: string | null;
  phone: string | null;
  website: string | null;
  hours: Hours | null;
  categories: string[] | null;
  rating: number | null;
  reviewCount: number | null;
  /** How the listing was read: SerpApi public results, the Google Business Profile API, or a person checking by hand. */
  method: 'serpapi' | 'gbp' | 'manual';
  /** Fields this source doesn't publish (Yelp search results carry no website, for example): shown as not read,
   *  never as missing from the listing. */
  unread?: ListingField[];
  checkedAt: ISODateTime;
}

/** A Google review, without the reviewer's name or text: the Hub needs the date, the stars and whether ARR replied. */
export interface Review {
  locationId: string;
  directory: Directory;
  id: string;
  rating: number;
  publishedAt: ISODateTime;
  repliedAt: ISODateTime | null;
  url: string | null;
}

/** Rating and review count on one day, so the trend survives each refresh. */
export interface RatingPoint {
  date: ISODate;
  locationId: string;
  directory: Directory;
  rating: number | null;
  reviewCount: number | null;
}

/** A competitor from the Google Maps results for an HVAC search near the location, in Google's order. */
export interface Competitor {
  locationId: string;
  position: number;
  name: string;
  rating: number | null;
  reviewCount: number | null;
  website: string | null;
}

export interface ListingsSnapshot {
  version: 1;
  takenAt: ISODateTime;
  listings: Listing[];
  reviews: Review[];
  history: RatingPoint[];
  competitors: Competitor[];
  /** Paid searches the refresh used, for the usage and cost page. */
  cost: { provider: 'serpapi'; searches: number; plan: string | null };
}
