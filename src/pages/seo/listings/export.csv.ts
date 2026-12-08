/* CSV of every listings field check: one row per location, directory and field. Lives under /seo/listings so access
 * gating follows the listings source, not the SEO one. */
import type { APIRoute } from 'astro';
import { BUSINESS_LOCATIONS, MANUAL_LISTING_CHECKS } from '../../../data/seo/business-locations.ts';
import { DIRECTORIES, type Directory } from '../../../domain/listings.ts';
import { directoryRows, withManual } from '../../../lib/seo/listings.ts';
import { toCsv } from '../../../lib/seo/tracking.ts';

export const GET: APIRoute = async ({ locals }) => {
  const snap = await locals.repos.listings.snapshot().catch(() => null);
  if (!snap) return new Response('No listings snapshot loaded yet.', { status: 404 });
  const listings = withManual(snap.listings, MANUAL_LISTING_CHECKS);
  const dirs = DIRECTORIES.map((d) => d.id);
  const label = (d: Directory) => DIRECTORIES.find((x) => x.id === d)!.label;
  const rows = BUSINESS_LOCATIONS.flatMap((loc) => directoryRows(loc, listings, dirs).flatMap((r) =>
    r.checks.length
      ? r.checks.map((c) => [loc.label, label(r.directory), c.field, c.status, c.canonical, c.listed, c.unconfirmed ? 'no' : 'yes', r.listings.length, r.listings[0]!.method, r.listings[0]!.checkedAt])
      : [[loc.label, label(r.directory), null, 'no listing', null, null, null, 0, null, null]]));
  const csv = toCsv(['Location', 'Directory', 'Field', 'Status', 'Canonical', 'Listed', 'Canonical confirmed', 'Listings found', 'Read by', 'Read at'], rows);
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="arr-listings-${snap.takenAt.slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' } });
};
