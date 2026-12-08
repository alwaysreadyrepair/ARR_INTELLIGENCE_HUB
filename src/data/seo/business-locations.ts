import type { BusinessLocation, Listing } from '../../domain/listings.ts';

/* The canonical record for each ARR location: what every directory listing should say. Named business-locations to
 * avoid confusion with the /seo/locations rank page. Values come from ARR's SEO notes (the Palos Park listing and the
 * Orland Park office address). Fields in `unconfirmed` wait on Jason: the Orland Park name and phone in particular.
 * A check against an unconfirmed value still runs, and the page says the canonical value is unconfirmed. */

/** Each directory names the HVAC category its own way; the check compares against these. */
const CATEGORY_NAMES = { yelp: 'Heating & Air Conditioning/HVAC', bing: 'HVAC Contractors' };

export const BUSINESS_LOCATIONS: BusinessLocation[] = [
  {
    id: 'palos-park',
    label: 'Palos Park',
    name: 'Always Ready Repair',
    street: '8755 W 131st St',
    city: 'Palos Park',
    state: 'IL',
    zip: '60464',
    phone: '(708) 671-0813',
    website: 'https://www.alwaysreadyrepair.com/',
    hours: null,
    categories: ['HVAC contractor'],
    directoryCategories: CATEGORY_NAMES,
    unconfirmed: ['hours', 'category']
  },
  {
    id: 'orland-park',
    label: 'Orland Park',
    name: 'Always Ready Repair',
    street: '15507 S 70th Ct',
    city: 'Orland Park',
    state: 'IL',
    zip: '60462',
    phone: '(708) 671-0813',
    website: 'https://www.alwaysreadyrepair.com/',
    hours: null,
    categories: ['HVAC contractor'],
    directoryCategories: CATEGORY_NAMES,
    unconfirmed: ['name', 'phone', 'hours', 'category']
  }
];

/** Search text used to find each location's public listings. */
export const LISTING_QUERIES: Record<string, string> = {
  'palos-park': 'Always Ready Repair Palos Park IL',
  'orland-park': 'Always Ready Repair Orland Park IL'
};

/** Phrases that identify ARR's own listings in search results (lower case). */
export const OWN_NAMES = ['always ready repair', 'always ready hvac', 'arr heating'];

/**
 * Directories with no API (Apple Business Connect, and Bing Places when SerpApi finds nothing) are checked by hand
 * once a month. Add one entry per check, with what the listing showed; `checkedAt` is the day of the check. Only used
 * for a location and directory that the automated refresh did not read.
 */
export const MANUAL_LISTING_CHECKS: Listing[] = [];
