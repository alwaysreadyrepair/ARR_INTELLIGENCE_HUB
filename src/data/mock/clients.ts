/* Synthetic ARR clients shaped like the Sera webhook mirror: ids, dates, statuses and amounts, no names or contact
 * details (webhooks don't carry them). Seeded, so every run and every test sees the same clients. */

import type {
  ClientAppointment, ClientDetail, ClientInvoice, ClientMembership, ClientQuote, ClientTimelineEvent
} from '../../domain/clients.ts';
import { summarize } from '../../lib/crm/clients.ts';
import { rng } from '../../lib/rng.ts';

const DAY = 86_400_000;
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const MEMBERSHIP_PRICE = 199;
/** Sera sends service categories as ids only; the mock uses readable stand-ins. */
const CATEGORIES = ['svccat_mock_furnace_repair', 'svccat_mock_ac_repair', 'svccat_mock_tune_up', 'svccat_mock_install', 'svccat_mock_water_heater'] as const;

export function buildMockClients(now: Date, count = 240): ClientDetail[] {
  const r = rng(2026);
  const id = (prefix: string) => `${prefix}_${Array.from({ length: 24 }, () => r.pick([...ALNUM])).join('')}`;
  const at = (t: number) => new Date(Math.min(t, now.getTime())).toISOString();
  const start = now.getTime() - 120 * DAY;
  const clients: ClientDetail[] = [];

  for (let n = 0; n < count; n++) {
    const customerId = id('cust');
    const timeline: ClientTimelineEvent[] = [];
    const appointments: ClientAppointment[] = [];
    const quotes: ClientQuote[] = [];
    const invoices: ClientInvoice[] = [];
    const memberships: ClientMembership[] = [];
    const addressIds = [id('addr'), ...(r.next() < 0.08 ? [id('addr')] : [])];
    const push = (t: number, type: string, extra: Partial<ClientTimelineEvent> = {}) =>
      timeline.push({ at: at(t), type, actor: type.startsWith('membership.expired') ? 'system' : 'staff', via: r.pick(['tech_app', 'admin_web', 'schedule']), jobId: null, amount: null, detail: null, ...extra });

    let t = start + r.next() * 110 * DAY;
    const jobs = r.weighted([[1, 60], [2, 28], [3, 9], [4, 3]] as const);
    for (let j = 0; j < jobs; j++) {
      const jobId = id('job');
      const windowStart = t + r.int(1, 10) * DAY;
      const appt: ClientAppointment = { id: id('appt'), jobId, category: r.pick(CATEGORIES), status: 'scheduled', windowStart: at(windowStart), completedAt: null, cancelledAt: null, technicians: r.int(1, 2) };
      appointments.push(appt);
      if (r.next() < 0.3) push(windowStart - 2 * DAY, 'appointment.rescheduled', { jobId });
      if (windowStart > now.getTime()) { t = windowStart; continue; }
      if (r.next() < 0.08) {
        appt.status = 'cancelled'; appt.cancelledAt = at(windowStart);
        push(windowStart, 'appointment.cancelled', { jobId, detail: r.pick(['customer_request', 'no_access', 'weather']) });
        t = windowStart; continue;
      }
      push(windowStart, 'appointment.trip_started', { jobId, via: 'tech_app' });
      const done = windowStart + r.int(1, 4) * 3_600_000;
      appt.status = 'completed'; appt.completedAt = at(done);
      push(done, 'appointment.completed', { jobId, via: 'tech_app' });

      const big = r.next() < 0.25;
      const proposals = r.int(1, big ? 3 : 1);
      let accepted: ClientQuote | null = null;
      for (let q = 0; q < proposals; q++) {
        const total = Math.round(big ? r.int(6_000, 22_000) : r.int(120, 900));
        const quote: ClientQuote = { id: id('quote'), jobId, status: 'proposed', total, proposedAt: at(done), acceptedAt: null };
        quotes.push(quote);
        push(done, 'quote.proposed', { jobId, amount: total, via: 'tech_app' });
        if (!accepted && r.next() < (big ? 0.45 : 0.85)) {
          const when = done + (big ? r.int(1, 9) * DAY : 0);
          quote.status = 'accepted'; quote.acceptedAt = at(when); accepted = quote;
          push(when, 'quote.accepted', { jobId, amount: total, detail: r.pick(['signature', 'verbal']) });
        }
      }
      if (accepted) {
        const paidAt = Date.parse(accepted.acceptedAt!) + (big ? r.int(1, 14) * DAY : 0);
        const inv: ClientInvoice = { id: id('inv'), jobId, status: null, total: accepted.total, paidAt: null, membershipId: null, lastPaymentFailedAt: null };
        invoices.push(inv);
        if (r.next() < 0.04) { inv.lastPaymentFailedAt = at(paidAt); push(paidAt, 'payment.failed', { jobId, amount: accepted.total }); }
        if (paidAt <= now.getTime() && r.next() < 0.92) { inv.status = 'paid'; inv.paidAt = at(paidAt + DAY); push(paidAt + DAY, 'invoice.paid', { jobId, amount: accepted.total }); }
      }
      t = done + r.int(5, 40) * DAY;
    }

    const roll = r.next();
    if (roll < 0.3) {
      const startsAt = start - r.int(0, 330) * DAY;
      const renewsAt = startsAt + 365 * DAY;
      const expired = roll < 0.06;
      memberships.push({
        id: id('mbr'), status: expired ? 'expired' : 'active', price: MEMBERSHIP_PRICE, startsAt: at(startsAt),
        renewsAt: expired ? null : at(renewsAt), endsAt: at(renewsAt), expiredAt: expired ? at(now.getTime() - r.int(1, 60) * DAY) : null
      });
      if (startsAt >= start) push(startsAt, 'membership.created', { amount: MEMBERSHIP_PRICE, via: 'admin_web' });
      if (expired) push(Date.parse(memberships[0]!.expiredAt!), 'membership.expired', { actor: 'system', via: null });
    }
    if (r.next() < 0.3) push(start + r.next() * 110 * DAY, 'customer.updated', { via: 'admin_web' });

    timeline.sort((a, b) => b.at.localeCompare(a.at));
    const firstSeenAt = timeline[timeline.length - 1]?.at ?? at(t);
    const lastSeenAt = timeline[0]?.at ?? firstSeenAt;
    const detail = { addressIds, memberships, appointments, quotes, invoices, timeline };
    clients.push({
      ...detail,
      summary: summarize(detail, { id: customerId, mergedInto: null, contact: null, firstSeenAt, lastSeenAt }, jobs)
    });
  }
  // The mirror only knows a client once Sera has sent an event about them.
  return clients.filter((c) => c.timeline.length > 0);
}
