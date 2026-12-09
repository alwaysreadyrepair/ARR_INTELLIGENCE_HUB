/* Synthetic competitor watch: two months for the mock competitors in ./seo.ts. Demo data only. */
import type { CompetitorWatchSnapshot, WatchedCompetitor, WatchedPage } from '../../domain/competitor-watch.ts';
import { adLibraryUrl } from '../../lib/seo/watch.ts';

const page = (domain: string, path: string, hash: string, offers: string[]): WatchedPage =>
  ({ url: `https://${domain}${path}`, title: null, hash, offers, error: null });
const c = (domain: string, name: string, x: Omit<WatchedCompetitor, 'domain' | 'name' | 'adLibraryUrl' | 'trackedSearches' | 'aiAnswered' | 'named'>, named = false): WatchedCompetitor =>
  ({ domain, name, named, trackedSearches: 48, aiAnswered: 30, adLibraryUrl: adLibraryUrl(name), ...x });

export function mockCompetitorWatch(now: Date): CompetitorWatchSnapshot {
  const day = (offsetDays: number) => new Date(now.getTime() - offsetDays * 86_400_000).toISOString();
  const month = (iso: string) => iso.slice(0, 7);
  const prev = day(31);
  const cur = day(2);
  return {
    version: 1,
    months: [
      { month: month(prev), takenAt: prev, sources: { seoTakenAt: prev, listingsTakenAt: prev }, competitors: [
        c('prairiestatecomfort.example', 'Prairie State Comfort', { searches: 21, overlap: 14, aiMentions: 9, rating: 4.7, reviews: 812,
          pages: [page('prairiestatecomfort.example', '/', 'a1', []), page('prairiestatecomfort.example', '/specials', 'a2', ['$89 furnace tune-up', '0% financing for 18 months'])] }),
        c('swsheating.example', 'Southwest Suburban Heating', { searches: 17, overlap: 11, aiMentions: 4, rating: 4.8, reviews: 433,
          pages: [page('swsheating.example', '/', 'b1', [])] }),
        c('lakeviewmech.example', 'Lakeview Mechanical', { searches: 12, overlap: 6, aiMentions: 2, rating: 4.5, reviews: 211, pages: null }),
        c('midwestclimatepros.example', 'Midwest Climate Pros', { searches: 9, overlap: 7, aiMentions: 5, rating: 4.9, reviews: 1290,
          pages: [page('midwestclimatepros.example', '/', 'd1', []), page('midwestclimatepros.example', '/coupons', 'd2', ['$50 off any repair'])] }),
        c('orlandairco.example', 'Orland Air Co.', { searches: 8, overlap: 6, aiMentions: 1, rating: 4.6, reviews: 148,
          pages: [page('orlandairco.example', '/', 'e1', [])] }, true)
      ] },
      { month: month(cur), takenAt: cur, sources: { seoTakenAt: cur, listingsTakenAt: cur }, competitors: [
        c('prairiestatecomfort.example', 'Prairie State Comfort', { searches: 24, overlap: 15, aiMentions: 11, rating: 4.7, reviews: 829,
          pages: [page('prairiestatecomfort.example', '/', 'a1', []), page('prairiestatecomfort.example', '/specials', 'a3', ['$79 furnace tune-up', '0% financing for 18 months'])] }),
        c('swsheating.example', 'Southwest Suburban Heating', { searches: 16, overlap: 11, aiMentions: 4, rating: 4.8, reviews: 436,
          pages: [page('swsheating.example', '/', 'b1', [])] }),
        c('midwestclimatepros.example', 'Midwest Climate Pros', { searches: 13, overlap: 9, aiMentions: 5, rating: 4.8, reviews: 1302,
          pages: [page('midwestclimatepros.example', '/', 'd1', []), page('midwestclimatepros.example', '/coupons', 'd2', ['$50 off any repair'])] }),
        c('willcountyhvac.example', 'Will County HVAC', { searches: 10, overlap: 5, aiMentions: 0, rating: 4.4, reviews: 97,
          pages: [page('willcountyhvac.example', '/', 'f1', [])] }),
        c('orlandairco.example', 'Orland Air Co.', { searches: 8, overlap: 6, aiMentions: 2, rating: 4.6, reviews: 151,
          pages: [page('orlandairco.example', '/', 'e1', []), page('orlandairco.example', '/promotions', 'e2', ['Free second opinion on replacements'])] }, true)
      ] }
    ]
  };
}
