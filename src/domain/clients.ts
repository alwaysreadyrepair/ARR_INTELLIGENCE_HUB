/* ARR clients as the Hub sees them: a read-only layer over Sera, which stays the system of record.
 *
 * Built from Sera's webhook deliveries (crm schema in Supabase), so a client exists here from the first event
 * Sera sent about them. Webhooks carry ids, dates and amounts but no names or contact details; `contact` is
 * null until those are loaded from the Sera API or a contact export. Amounts are ARR-internal. */

export type MembershipState = 'active' | 'expired' | 'none';

export interface ClientSummary {
  /** Sera customer id, e.g. cust_2MSx… */
  id: string;
  /** Set when Sera merged this record into another one. */
  mergedInto: string | null;
  contact: { name: string | null; email: string | null; phone: string | null } | null;
  firstSeenAt: string;
  lastSeenAt: string;
  addresses: number;
  jobs: number;
  appointmentsCompleted: number;
  lastServiceAt: string | null;
  quotesProposed: number;
  quotesAccepted: number;
  /** Proposed and not accepted, as far as the events show. */
  openQuoteValue: number;
  paidInvoices: number;
  paidTotal: number;
  failedPayments: number;
  membership: MembershipState;
  membershipRenewsAt: string | null;
}

export const CLIENT_SORTS = ['lastSeen', 'paid', 'jobs', 'firstSeen'] as const;
export type ClientSort = (typeof CLIENT_SORTS)[number];
export const CLIENT_FLAGS = ['openQuote', 'failedPayment', 'renewingSoon'] as const;
export type ClientFlag = (typeof CLIENT_FLAGS)[number];

export interface ClientQuery {
  /** Sera customer id, or part of one. */
  q?: string;
  membership?: MembershipState;
  flag?: ClientFlag;
  /** A Hub tag (Hub-owned, never sent to Sera). */
  tag?: string;
  sort?: ClientSort;
  dir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

/** Counts with their denominators. No scores. */
export interface ClientOverview {
  clients: number;
  activeMembers: number;
  expiredMembers: number;
  /** Active memberships renewing in the next 30 days. */
  renewingSoon: number;
  openQuotes: number;
  openQuoteValue: number;
  paidInvoices: number;
  paidTotal: number;
  failedPayments: number;
  /** Clients with at least one completed appointment. */
  served: number;
  /** First and newest Sera event in the mirror: the window every count covers. */
  since: string | null;
  asOf: string | null;
}

export interface ClientTimelineEvent {
  at: string;
  type: string;
  /** staff, system or customer, as Sera reports it. */
  actor: string | null;
  /** admin_web, tech_app, schedule… */
  via: string | null;
  jobId: string | null;
  amount: number | null;
  detail: string | null;
}

export interface ClientAppointment { id: string; jobId: string | null; category: string | null; status: string; windowStart: string | null; completedAt: string | null; cancelledAt: string | null; technicians: number }
export interface ClientQuote { id: string; jobId: string | null; status: string; total: number | null; proposedAt: string | null; acceptedAt: string | null }
export interface ClientInvoice { id: string; jobId: string | null; status: string | null; total: number | null; paidAt: string | null; membershipId: string | null; lastPaymentFailedAt: string | null }
export interface ClientMembership { id: string; status: string; price: number | null; startsAt: string | null; renewsAt: string | null; endsAt: string | null; expiredAt: string | null }

export interface ClientDetail {
  summary: ClientSummary;
  addressIds: string[];
  memberships: ClientMembership[];
  appointments: ClientAppointment[];
  quotes: ClientQuote[];
  invoices: ClientInvoice[];
  timeline: ClientTimelineEvent[];
}

export const isClientId = (id: string) => /^cust_[A-Za-z0-9]{8,40}$/.test(id);

export const EVENT_LABEL: Record<string, string> = {
  'appointment.trip_started': 'Technician on the way',
  'appointment.completed': 'Appointment completed',
  'appointment.cancelled': 'Appointment cancelled',
  'appointment.rescheduled': 'Appointment rescheduled',
  'quote.proposed': 'Quote proposed',
  'quote.accepted': 'Quote accepted',
  'invoice.paid': 'Invoice paid',
  'payment.failed': 'Payment failed',
  'membership.created': 'Membership started',
  'membership.renewed': 'Membership renewed',
  'membership.expired': 'Membership expired',
  'customer.updated': 'Customer record updated',
  'customer.merged': 'Merged into another record'
};

/* ---- Analytics (/clients/analytics). Counts and sums with their inputs; no scores. ---- */

export interface ClientWeek {
  /** Monday of the week, America/Chicago. */
  week: string;
  /** Clients first seen in the mirror that week (not necessarily new to ARR). */
  newClients: number;
  visits: number;
  quotesProposed: number;
  quotesProposedValue: number;
  quotesAccepted: number;
  quotesAcceptedValue: number;
  invoicesPaid: number;
  paidTotal: number;
  membershipsCreated: number;
  membershipsRenewed: number;
  membershipsExpired: number;
  failedPayments: number;
}

export interface ClientCohort {
  /** First day of the month of the client's first completed visit in the mirror. */
  month: string;
  clients: number;
  /** Clients back for a different job within N months of that first visit; null until N months have passed for the
   *  whole cohort. `soFar` counts any return seen up to now. */
  returned: { m1: number | null; m3: number | null; m6: number | null; m12: number | null; soFar: number };
}

export interface ClientCategory { id: string; visits: number; clients: number; paidInvoices: number; paidTotal: number }

export interface ClientAnalytics {
  since: string | null;
  asOf: string | null;
  weeks: ClientWeek[];
  cohorts: ClientCohort[];
  categories: ClientCategory[];
  revenue: {
    paidTotal: number; paidInvoices: number; payingClients: number; repeatPayingClients: number;
    /** Paid by clients who are active members now. */
    memberClientsPaidTotal: number;
    /** Invoices Sera links to a membership. */
    membershipInvoicesPaid: number; membershipInvoicesPaidTotal: number;
  };
  quotes: { proposed: number; proposedValue: number; accepted: number; acceptedValue: number; medianDaysToAccept: number | null };
}

/** From the Sera contact export, matched to the county property snapshot by street line and ZIP. */
export interface ClientsByZip {
  exportAsOf: string | null;
  locations: number;
  matched: number;
  zips: { zip: string; label: string | null; clients: number; members: number; matchedHomes: number; homes: number | null }[];
  decades: { decade: number; clients: number }[];
}

/* ---- The Hub layer: notes, tags, segments and work lists. Hub-owned; Sera is never written to. ---- */

export interface ClientNote { id: string; body: string; author: string; at: string }
export interface ClientTag { tag: string; author: string; at: string }
export interface ClientLayer { notes: ClientNote[]; tags: ClientTag[] }

/** What a segment saves: the client-list filters, re-run every time the segment is opened. */
export type SegmentCriteria = Pick<ClientQuery, 'q' | 'membership' | 'flag' | 'tag' | 'sort' | 'dir'>;
export interface ClientSegment { id: string; name: string; criteria: SegmentCriteria; author: string; createdAt: string }

export const WORKLISTS = ['failedPayment', 'staleQuote', 'renewing', 'membersNoVisit'] as const;
export type Worklist = (typeof WORKLISTS)[number];
export interface WorkItem {
  customerId: string;
  /** The Sera record to open: membership, invoice, quote, or the customer for membersNoVisit. */
  itemId: string;
  at: string | null;
  amount: number | null;
  detail: string | null;
}

export const NOTE_MAX = 4000;
/** Lower-case letters, digits, spaces and hyphens; 1–32 characters. Returns null for anything else. */
export function normalizeTag(raw: string | null | undefined): string | null {
  const t = (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return /^[a-z0-9][a-z0-9 -]{0,31}$/.test(t) ? t : null;
}

export class DuplicateSegment extends Error {
  constructor(name: string) { super(`A segment called “${name}” already exists.`); this.name = 'DuplicateSegment'; }
}

/** The client-list filters a segment keeps; anything else in the object is dropped. */
export function segmentCriteria(raw: Record<string, unknown>): SegmentCriteria {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : undefined);
  const pick = <T extends string>(v: unknown, allowed: readonly T[]) => (allowed as readonly unknown[]).includes(v) ? (v as T) : undefined;
  const out: SegmentCriteria = {
    q: str(raw.q),
    membership: pick(raw.membership, ['active', 'expired', 'none'] as const),
    flag: pick(raw.flag, CLIENT_FLAGS),
    tag: normalizeTag(str(raw.tag)) ?? undefined,
    sort: pick(raw.sort, CLIENT_SORTS),
    dir: pick(raw.dir, ['asc', 'desc'] as const)
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as SegmentCriteria;
}

/* ---- Membership retention (/clients/members). Lists and monthly counts; nothing is sent from the Hub. ---- */

/** One Sera membership with the member's last completed visit. Ids only: contact fields wait on the Sera contact data. */
export interface MemberRecord {
  customerId: string;
  membershipId: string;
  status: string;
  planId: string | null;
  price: number | null;
  startsAt: string | null;
  createdAt: string | null;
  renewsAt: string | null;
  endsAt: string | null;
  expiredAt: string | null;
  lastServiceAt: string | null;
}

/** What the report is built from: every membership plus the membership events in the mirror. */
export interface MembershipInput {
  memberships: MemberRecord[];
  events: { type: 'membership.created' | 'membership.renewed' | 'membership.expired'; at: string }[];
  /** First and newest Sera event in the mirror. */
  since: string | null;
  asOf: string | null;
}

export type TuneUpSeason = 'heating' | 'cooling';
export interface MemberListRow extends MemberRecord {
  /** The date the row is listed for: renewal or end date, lapse date, or last visit. */
  at: string | null;
  /** Why the row is on the list, in words. */
  reason: string;
}

export interface MembershipMonth { month: string; activeAtEnd: number; created: number; renewed: number; lapsed: number }

export interface MembershipReport {
  since: string | null;
  asOf: string | null;
  /** Customers with at least one active membership (same rule as the client list). */
  activeMembers: number;
  activeMemberships: number;
  tuneUps: { months: { month: string; season: TuneUpSeason | null }[]; rows: (MemberListRow & { season: TuneUpSeason })[] };
  expiring30: MemberListRow[];
  expiring60: MemberListRow[];
  lapsed90: MemberListRow[];
  noVisitThisSeason: { season: TuneUpSeason; opened: string; rows: MemberListRow[] };
  months: MembershipMonth[];
}

export const MEMBER_LISTS = ['tuneUps', 'expiring30', 'expiring60', 'lapsed90', 'noVisitThisSeason'] as const;
export type MemberList = (typeof MEMBER_LISTS)[number];
