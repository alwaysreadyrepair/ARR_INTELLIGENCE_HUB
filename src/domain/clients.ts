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

export interface ClientAppointment { id: string; jobId: string | null; status: string; windowStart: string | null; completedAt: string | null; cancelledAt: string | null; technicians: number }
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
