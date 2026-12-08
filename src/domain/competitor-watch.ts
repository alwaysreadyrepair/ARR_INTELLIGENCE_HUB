/* Competitor watch (growth module 7): one entry per month, built by `npm run competitors:watch` from the SEO and
 * listings snapshots plus a fetch of each competitor's own site. Months are kept so two can be compared side by
 * side. Counts with their denominators; no composite score. */

export type ISODateTime = string;

export interface WatchedPage {
  url: string;
  title: string | null;
  /** SHA-256 of the page's visible text, to spot changes month to month. Null when the fetch failed. */
  hash: string | null;
  /** Lines that read like offers or prices ($ amounts, % off, financing, coupons), up to 12. */
  offers: string[];
  error: string | null;
}

export interface WatchedCompetitor {
  domain: string;
  name: string;
  /** Named by Jason as a rival (src/data/seo/rivals.ts), as opposed to found in our tracked searches. */
  named: boolean;
  /** Tracked searches (keyword × city × device) where the domain is in the top 10, latest refresh that month. */
  searches: number | null;
  /** Of those, how many also have ARR in the top 10. */
  overlap: number | null;
  /** Denominator: tracked searches checked in that refresh. */
  trackedSearches: number | null;
  /** AI answers that name the competitor, of answered prompts, in the month. */
  aiMentions: number | null;
  aiAnswered: number | null;
  /** Google rating and review count from the listings refresh (Maps results near our locations). */
  rating: number | null;
  reviews: number | null;
  /** Meta ads: the Ad Library API returns only political and issue ads for the US, so commercial ads are a link to
   *  the Ad Library website, checked by a person. */
  adLibraryUrl: string;
  /** Homepage plus offer and pricing pages found on it. Null when the site wasn't checked. */
  pages: WatchedPage[] | null;
}

export interface WatchMonth {
  /** YYYY-MM */
  month: string;
  takenAt: ISODateTime;
  sources: { seoTakenAt: ISODateTime | null; listingsTakenAt: ISODateTime | null };
  competitors: WatchedCompetitor[];
}

export interface CompetitorWatchSnapshot {
  version: 1;
  months: WatchMonth[];
}

export type WatchChangeKind = 'new' | 'gone' | 'searches' | 'ai' | 'reviews' | 'rating' | 'site' | 'offers';
export interface WatchChange { domain: string; name: string; kind: WatchChangeKind; text: string }
