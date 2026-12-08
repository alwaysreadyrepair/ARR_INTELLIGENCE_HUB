/* Client rollups shared by the mock repository and tests. The Supabase side does the same work in SQL
 * (crm.client_summary in infra/supabase/crm-clients-api.sql); keep the two definitions in step. */

import type { ClientAnalytics, ClientCohort, ClientDetail, ClientOverview, ClientQuery, ClientSummary, ClientWeek, MembershipState, WorkItem, Worklist } from '../../domain/clients.ts';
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

/* ---- Analytics, mirroring hub_clients_analytics() in infra/supabase/crm-clients-analytics.sql. ---- */

const TZ = 'America/Chicago';
const localParts = (iso: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), dow: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday!) };
};
/** Monday of the local week, as YYYY-MM-DD. */
export function weekOf(iso: string): string {
  const { y, m, d, dow } = localParts(iso);
  return new Date(Date.UTC(y, m - 1, d - dow)).toISOString().slice(0, 10);
}
export const monthOf = (iso: string) => { const { y, m } = localParts(iso); return `${y}-${String(m).padStart(2, '0')}-01`; };
const addMonths = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.getTime(); };

const EMPTY_WEEK = (week: string): ClientWeek => ({
  week, newClients: 0, visits: 0, quotesProposed: 0, quotesProposedValue: 0, quotesAccepted: 0, quotesAcceptedValue: 0,
  invoicesPaid: 0, paidTotal: 0, membershipsCreated: 0, membershipsRenewed: 0, membershipsExpired: 0, failedPayments: 0
});

export function analyticsOf(details: ClientDetail[]): ClientAnalytics {
  const weeks = new Map<string, ClientWeek>();
  const wk = (iso: string) => { const k = weekOf(iso); let w = weeks.get(k); if (!w) weeks.set(k, (w = EMPTY_WEEK(k))); return w; };
  const events = details.flatMap((d) => d.timeline);
  for (const e of events) {
    const w = wk(e.at);
    const amount = e.amount ?? 0;
    switch (e.type) {
      case 'appointment.completed': w.visits++; break;
      case 'quote.proposed': w.quotesProposed++; w.quotesProposedValue += amount; break;
      case 'quote.accepted': w.quotesAccepted++; w.quotesAcceptedValue += amount; break;
      case 'invoice.paid': w.invoicesPaid++; w.paidTotal += amount; break;
      case 'membership.created': w.membershipsCreated++; break;
      case 'membership.renewed': w.membershipsRenewed++; break;
      case 'membership.expired': w.membershipsExpired++; break;
      case 'payment.failed': w.failedPayments++; break;
    }
  }
  for (const d of details) if (!d.summary.mergedInto) wk(d.summary.firstSeenAt).newClients++;
  const asOf = events.reduce<string | null>((m, e) => (!m || e.at > m ? e.at : m), null);
  const since = events.reduce<string | null>((m, e) => (!m || e.at < m ? e.at : m), null);

  // Cohorts: month of each client's first completed visit; a return is a completed visit on a different job.
  const cohorts = new Map<string, { clients: number; back: number[] }>();
  for (const d of details) {
    const visits = d.appointments.filter((a) => a.status === 'completed' && a.completedAt).sort((a, b) => a.completedAt!.localeCompare(b.completedAt!));
    const first = visits[0];
    if (!first) continue;
    const back = visits.find((v) => v.jobId !== first.jobId && v.completedAt! > first.completedAt!);
    const c = cohorts.get(monthOf(first.completedAt!)) ?? { clients: 0, back: [] };
    c.clients++;
    if (back) c.back.push((Date.parse(back.completedAt!) - Date.parse(first.completedAt!)) / (30.4375 * DAY));
    cohorts.set(monthOf(first.completedAt!), c);
  }
  const asOfT = asOf ? Date.parse(asOf) : 0;
  const within = (c: { back: number[] }, month: string, n: number) => (addMonths(month, n + 1) <= asOfT ? c.back.filter((m) => m <= n).length : null);
  const cohortRows: ClientCohort[] = [...cohorts].sort(([a], [b]) => a.localeCompare(b)).map(([month, c]) => ({
    month, clients: c.clients,
    returned: { m1: within(c, month, 1), m3: within(c, month, 3), m6: within(c, month, 6), m12: within(c, month, 12), soFar: c.back.length }
  }));

  // Categories: completed visits and distinct clients per category; paid invoices on that category's jobs.
  const jobCat = new Map<string, string>();
  for (const d of details) for (const a of d.appointments) if (a.jobId && a.category) jobCat.set(a.jobId, a.category);
  const cats = new Map<string, { visits: number; clients: Set<string>; paidInvoices: number; paidTotal: number }>();
  const cat = (id: string) => { let c = cats.get(id); if (!c) cats.set(id, (c = { visits: 0, clients: new Set(), paidInvoices: 0, paidTotal: 0 })); return c; };
  for (const d of details) {
    for (const a of d.appointments) if (a.category && a.status === 'completed') { const c = cat(a.category); c.visits++; c.clients.add(d.summary.id); }
    for (const i of d.invoices) { const id = i.jobId && jobCat.get(i.jobId); if (id && i.status === 'paid') { const c = cat(id); c.paidInvoices++; c.paidTotal += i.total ?? 0; } }
  }

  const paid = details.flatMap((d) => d.invoices.filter((i) => i.status === 'paid').map((i) => ({ i, c: d.summary })));
  const quotes = details.flatMap((d) => d.quotes);
  const accepted = quotes.filter((q) => q.acceptedAt && q.proposedAt).map((q) => (Date.parse(q.acceptedAt!) - Date.parse(q.proposedAt!)) / DAY).sort((a, b) => a - b);
  const mid = accepted.length / 2;
  return {
    since, asOf,
    weeks: [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week)),
    cohorts: cohortRows,
    categories: [...cats].map(([id, c]) => ({ id, visits: c.visits, clients: c.clients.size, paidInvoices: c.paidInvoices, paidTotal: c.paidTotal }))
      .sort((a, b) => b.visits - a.visits),
    revenue: {
      paidTotal: sum(paid.map((p) => p.i.total)), paidInvoices: paid.length,
      payingClients: new Set(paid.map((p) => p.c.id)).size,
      repeatPayingClients: details.filter((d) => d.invoices.filter((i) => i.status === 'paid').length >= 2).length,
      memberClientsPaidTotal: sum(paid.filter((p) => p.c.membership === 'active').map((p) => p.i.total)),
      membershipInvoicesPaid: paid.filter((p) => p.i.membershipId).length,
      membershipInvoicesPaidTotal: sum(paid.filter((p) => p.i.membershipId).map((p) => p.i.total))
    },
    quotes: {
      proposed: quotes.filter((q) => q.proposedAt).length, proposedValue: sum(quotes.filter((q) => q.proposedAt).map((q) => q.total)),
      accepted: quotes.filter((q) => q.status === 'accepted').length, acceptedValue: sum(quotes.filter((q) => q.status === 'accepted').map((q) => q.total)),
      medianDaysToAccept: accepted.length ? (accepted.length % 2 ? accepted[Math.floor(mid)]! : (accepted[mid - 1]! + accepted[mid]!) / 2) : null
    }
  };
}

/** The work lists, computed the way hub_clients_worklist computes them in SQL. */
export function worklistOf(details: ClientDetail[], kind: Worklist, now: Date): WorkItem[] {
  const t = now.getTime();
  const DAY = 86_400_000;
  const ms = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
  const items: WorkItem[] = [];
  for (const d of details) {
    const customerId = d.summary.id;
    if (kind === 'renewing') for (const m of d.memberships) {
      const r = ms(m.renewsAt);
      if (m.status === 'active' && r >= t && r <= t + 30 * DAY) items.push({ customerId, itemId: m.id, at: m.renewsAt, amount: m.price, detail: null });
    }
    if (kind === 'failedPayment') for (const i of d.invoices)
      if (i.lastPaymentFailedAt && i.status !== 'paid') items.push({ customerId, itemId: i.id, at: i.lastPaymentFailedAt, amount: i.total, detail: null });
    if (kind === 'staleQuote') for (const q of d.quotes)
      if (q.status === 'proposed' && ms(q.proposedAt) < t - 14 * DAY) items.push({ customerId, itemId: q.id, at: q.proposedAt, amount: q.total, detail: q.jobId });
    if (kind === 'membersNoVisit') {
      const s = d.summary;
      if (s.membership === 'active' && (!s.lastServiceAt || ms(s.lastServiceAt) < t - 365 * DAY))
        items.push({ customerId, itemId: customerId, at: s.lastServiceAt, amount: null, detail: null });
    }
  }
  const at = (x: WorkItem) => (x.at ? Date.parse(x.at) : -Infinity);
  return items.sort(kind === 'failedPayment' ? (a, b) => at(b) - at(a) : (a, b) => at(a) - at(b) || a.customerId.localeCompare(b.customerId));
}

/** Who may write notes, tags and segments: operators and admins. The local dev stub only writes to mock data. */
export function canEditLayer(user: { role: Role; stub: boolean }, kind: 'mock' | 'supabase'): boolean {
  return canSeeClientContact(user.role) && (!user.stub || kind === 'mock');
}
