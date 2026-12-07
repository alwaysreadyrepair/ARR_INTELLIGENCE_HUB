/* Client rollups shared by the mock repository and tests. The Supabase side does the same work in SQL
 * (crm.client_summary in infra/supabase/crm-clients-api.sql); keep the two definitions in step. */

import type { ClientDetail, ClientOverview, ClientQuery, ClientSummary, MembershipState } from '../../domain/clients.ts';
import type { Role } from '../session.ts';

const DAY = 86_400_000;

const sum = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);
const latest = (xs: (string | null)[]) => xs.reduce<string | null>((m, x) => (x && (!m || x > m) ? x : m), null);
const earliest = (xs: (string | null)[]) => xs.reduce<string | null>((m, x) => (x && (!m || x < m) ? x : m), null);

/** Rebuild a summary's counts from the detail records, the way crm.client_summary does. */
export function summarize(d: Omit<ClientDetail, 'summary'>, base: Pick<ClientSummary, 'id' | 'mergedInto' | 'contact' | 'firstSeenAt' | 'lastSeenAt'>, jobs: number): ClientSummary {
  const active = d.memberships.filter((m) => m.status === 'active');
  const membership: MembershipState = active.length ? 'active' : d.memberships.some((m) => m.status === 'expired') ? 'expired' : 'none';
  const open = d.quotes.filter((q) => q.status === 'proposed');
  const paid = d.invoices.filter((i) => i.status === 'paid');
  return {
    ...base,
    addresses: d.addressIds.length,
    jobs,
    appointmentsCompleted: d.appointments.filter((a) => a.status === 'completed').length,
    lastServiceAt: latest(d.appointments.map((a) => a.completedAt)),
    quotesProposed: d.quotes.filter((q) => q.proposedAt).length,
    quotesAccepted: d.quotes.filter((q) => q.status === 'accepted').length,
    openQuoteValue: sum(open.map((q) => q.total)),
    paidInvoices: paid.length,
    paidTotal: sum(paid.map((i) => i.total)),
    failedPayments: d.timeline.filter((e) => e.type === 'payment.failed').length,
    membership,
    membershipRenewsAt: earliest(active.map((m) => m.renewsAt))
  };
}

const renewingSoon = (c: ClientSummary, now: Date) =>
  c.membershipRenewsAt != null && Date.parse(c.membershipRenewsAt) >= now.getTime() && Date.parse(c.membershipRenewsAt) <= now.getTime() + 30 * DAY;

export function matchesClient(c: ClientSummary, q: ClientQuery, now: Date, openQuotes: number): boolean {
  if (q.q && !c.id.toLowerCase().includes(q.q.trim().toLowerCase())) return false;
  if (q.membership && c.membership !== q.membership) return false;
  if (q.flag === 'openQuote' && openQuotes === 0) return false;
  if (q.flag === 'failedPayment' && c.failedPayments === 0) return false;
  if (q.flag === 'renewingSoon' && !renewingSoon(c, now)) return false;
  return true;
}

const SORT_KEY: Record<NonNullable<ClientQuery['sort']>, (c: ClientSummary) => number> = {
  lastSeen: (c) => Date.parse(c.lastSeenAt),
  firstSeen: (c) => Date.parse(c.firstSeenAt),
  paid: (c) => c.paidTotal,
  jobs: (c) => c.jobs
};

export function sortClients(xs: ClientSummary[], q: ClientQuery): ClientSummary[] {
  const key = SORT_KEY[q.sort ?? 'lastSeen'];
  const dir = q.dir === 'asc' ? 1 : -1;
  return [...xs].sort((a, b) => (key(a) - key(b)) * dir || a.id.localeCompare(b.id));
}

export function overviewOf(details: ClientDetail[], now: Date): ClientOverview {
  const s = details.map((d) => d.summary);
  const times = details.flatMap((d) => d.timeline.map((e) => e.at));
  const open = details.flatMap((d) => d.quotes.filter((q) => q.status === 'proposed'));
  return {
    clients: s.filter((c) => !c.mergedInto).length,
    activeMembers: s.filter((c) => c.membership === 'active').length,
    expiredMembers: s.filter((c) => c.membership === 'expired').length,
    renewingSoon: s.filter((c) => renewingSoon(c, now)).length,
    openQuotes: open.length,
    openQuoteValue: sum(open.map((q) => q.total)),
    paidInvoices: sum(s.map((c) => c.paidInvoices)),
    paidTotal: sum(s.map((c) => c.paidTotal)),
    failedPayments: sum(s.map((c) => c.failedPayments)),
    served: s.filter((c) => c.appointmentsCompleted > 0).length,
    since: earliest(times),
    asOf: latest(times)
  };
}

/** Share as a whole percent, or null when the denominator is zero (show the counts, not a made-up rate). */
export const share = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : null);

/** Names, phones and emails are for the people who act on them. Viewers and analysts see the same client without them. */
export const canSeeClientContact = (role: Role) => role === 'operator' || role === 'admin';
export const forRole = <T extends { contact: ClientSummary['contact'] }>(c: T, role: Role): T =>
  canSeeClientContact(role) ? c : { ...c, contact: null };
