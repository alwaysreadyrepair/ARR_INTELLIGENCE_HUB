/* CSV of one membership list from /clients/members. Sera ids, dates and amounts only: no contact fields until the
 * Sera contact data is loaded, and then only for roles that may see them. */
import type { APIRoute } from 'astro';
import { MEMBER_LISTS } from '../../../domain/clients.ts';
import { membershipReport } from '../../../lib/crm/members.ts';
import { toCsv } from '../../../lib/seo/tracking.ts';

export const GET: APIRoute = async ({ url, locals }) => {
  const list = url.searchParams.get('list');
  if (!(MEMBER_LISTS as readonly (string | null)[]).includes(list)) return new Response('Unknown list.', { status: 404 });
  const r = membershipReport(await locals.repos.clients.memberships(), locals.now);
  const rows = list === 'tuneUps' ? r.tuneUps.rows : list === 'noVisitThisSeason' ? r.noVisitThisSeason.rows : r[list as 'expiring30' | 'expiring60' | 'lapsed90'];
  const csv = toCsv(
    ['Sera customer id', 'Membership id', 'Status', 'Listed for', 'Why listed', 'Last visit', 'Renews', 'Ends', 'Expired', 'Price (ARR-internal)'],
    rows.map((x) => [x.customerId, x.membershipId, x.status, x.at, x.reason, x.lastServiceAt, x.renewsAt, x.endsAt, x.expiredAt, x.price])
  );
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="arr-members-${list}-${locals.now.toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store'
    }
  });
};
