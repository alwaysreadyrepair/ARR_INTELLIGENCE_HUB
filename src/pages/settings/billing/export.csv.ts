/* Every posting in the billing snapshot, with the register vendor it matched. Admins only, like the page. */
import type { APIRoute } from 'astro';
import { vendorMatcher } from '../../../lib/billing/watch.ts';
import { toCsv } from '../../../lib/seo/tracking.ts';

export const GET: APIRoute = async ({ locals }) => {
  if (locals.user.role !== 'admin') return new Response('Administrators only.', { status: 403 });
  const s = await locals.repos.billing.snapshot();
  if (!s) return new Response('No billing data loaded yet.', { status: 404 });
  const match = vendorMatcher(s.register);
  const rows = [...s.postings].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).map((p) => {
    const v = match(p.vendor);
    return [p.date, p.vendor, v?.name ?? (p.vendor ? 'Not in register' : 'No vendor'), v?.status, p.category, p.usd, p.id];
  });
  return new Response(toCsv(['Date', 'QuickBooks payee', 'Register vendor', 'Status', 'Category', 'Amount (USD)', 'Posting ID'], rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="arr-subscriptions-${s.coverage.start}-to-${s.coverage.end}.csv"`,
      'Cache-Control': 'no-store'
    }
  });
};
