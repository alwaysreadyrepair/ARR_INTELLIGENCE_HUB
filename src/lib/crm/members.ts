/* Membership retention lists and monthly counts for /clients/members. Mock and Supabase both feed this the same
 * MembershipInput (Supabase via hub_clients_memberships in infra/supabase/crm-clients-members.sql), so the rules
 * live in one place. Counts with their inputs; no scores. Nothing here sends anything. */

import type { MemberListRow, MemberRecord, MembershipInput, MembershipMonth, MembershipReport, TuneUpSeason } from '../../domain/clients.ts';
import { MEMBER_WINDOWS, TUNE_UP_SEASONS } from '../../data/clients/membership-terms.ts';
import { monthOf } from './clients.ts';

const DAY = 86_400_000;
const TZ = 'America/Chicago';

const local = (t: number) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), min: Number(p.minute) };
};

/** Midnight at the start of a local Chicago date, as epoch ms. */
export function chicagoMidnight(y: number, m: number, d = 1): number {
  const guess = Date.UTC(y, m - 1, d);
  const l = local(guess);
  const offset = Date.UTC(l.y, l.m - 1, l.d, l.h, l.min) - guess;
  return guess - offset;
}

const monthKey = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}-01`;
const nextMonth = (y: number, m: number) => (m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 });
const ms = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
const seasonOf = (m: number): TuneUpSeason | null =>
  (Object.keys(TUNE_UP_SEASONS) as TuneUpSeason[]).find((s) => m >= TUNE_UP_SEASONS[s].from && m <= TUNE_UP_SEASONS[s].to) ?? null;
const shortDay = (t: number) => new Date(t).toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric' });

/** The most recent tune-up season that has opened by `now`, with its opening instant. */
export function currentSeason(now: Date): { season: TuneUpSeason; opened: number } {
  const { y } = local(now.getTime());
  const opened = [y, y - 1].flatMap((yr) => (Object.keys(TUNE_UP_SEASONS) as TuneUpSeason[])
    .map((season) => ({ season, opened: chicagoMidnight(yr, TUNE_UP_SEASONS[season].from) })))
    .filter((s) => s.opened <= now.getTime())
    .sort((a, b) => b.opened - a.opened);
  return opened[0]!;
}

const noVisitSince = (r: MemberRecord, t: number) => !r.lastServiceAt || ms(r.lastServiceAt) < t;
const byNullsFirst = (a: MemberListRow, b: MemberListRow) =>
  (a.at ? ms(a.at) : -Infinity) - (b.at ? ms(b.at) : -Infinity) || a.customerId.localeCompare(b.customerId);

export function membershipReport(input: MembershipInput, now: Date): MembershipReport {
  const t = now.getTime();
  const all = input.memberships;
  const active = all.filter((r) => r.status === 'active');
  const activeCustomers = new Set(active.map((r) => r.customerId));

  // Tune-ups due this month and next: active members with no completed visit since that season opened.
  const here = local(t);
  const after = nextMonth(here.y, here.m);
  const months = [here, after].map(({ y, m }) => ({ y, m, month: monthKey(y, m), season: seasonOf(m) }));
  const tuneRows = new Map<string, MemberListRow & { season: TuneUpSeason }>();
  for (const mo of months) {
    if (!mo.season) continue;
    const opens = chicagoMidnight(mo.y, TUNE_UP_SEASONS[mo.season].from);
    for (const r of active) {
      const key = `${r.membershipId}:${mo.season}`;
      if (tuneRows.has(key) || !noVisitSince(r, opens)) continue;
      tuneRows.set(key, { ...r, season: mo.season, at: r.lastServiceAt, reason: `${TUNE_UP_SEASONS[mo.season].label}: no visit since ${shortDay(opens)}` });
    }
  }

  // Expiring: active memberships whose end date (or renewal date when Sera sends no end date) falls in the window.
  const endOf = (r: MemberRecord) => r.endsAt ?? r.renewsAt;
  const expiring = (lo: number, hi: number) => active
    .filter((r) => { const e = ms(endOf(r)); return e >= t + lo * DAY && e <= t + hi * DAY && (lo === 0 || e > t + lo * DAY); })
    .map((r) => ({ ...r, at: endOf(r), reason: r.endsAt ? 'Ends' : 'Renewal due' }))
    .sort((a, b) => ms(a.at) - ms(b.at) || a.customerId.localeCompare(b.customerId));

  // Lapsed: expired in the window, and the customer has no other active membership.
  const lapsed90 = all
    .filter((r) => r.status === 'expired' && !activeCustomers.has(r.customerId) && ms(r.expiredAt) >= t - MEMBER_WINDOWS.lapsedDays * DAY && ms(r.expiredAt) <= t)
    .map((r) => ({ ...r, at: r.expiredAt, reason: 'Expired, not renewed' }))
    .sort((a, b) => ms(b.at) - ms(a.at) || a.customerId.localeCompare(b.customerId));

  const season = currentSeason(now);
  const noVisit = active.filter((r) => noVisitSince(r, season.opened))
    .map((r) => ({ ...r, at: r.lastServiceAt, reason: r.lastServiceAt ? 'Last visit before the season opened' : 'No completed visit in the mirror' }))
    .sort(byNullsFirst);

  return {
    since: input.since,
    asOf: input.asOf,
    activeMembers: activeCustomers.size,
    activeMemberships: active.length,
    tuneUps: { months: months.map(({ month, season: s }) => ({ month, season: s })), rows: [...tuneRows.values()].sort(byNullsFirst) },
    expiring30: expiring(0, MEMBER_WINDOWS.expiringSoonDays),
    expiring60: expiring(MEMBER_WINDOWS.expiringSoonDays, MEMBER_WINDOWS.expiringLaterDays),
    lapsed90,
    noVisitThisSeason: { season: season.season, opened: new Date(season.opened).toISOString(), rows: noVisit },
    months: monthlyCounts(input, now)
  };
}

/** Per local month from the first event in the mirror to now: memberships active at month end, and the
 *  created, renewed and expired events Sera sent that month. */
export function monthlyCounts(input: MembershipInput, now: Date): MembershipMonth[] {
  if (!input.since) return [];
  const t = now.getTime();
  const counts = new Map<string, MembershipMonth>();
  const first = local(Date.parse(input.since));
  const last = local(t);
  for (let { y, m } = first; y < last.y || (y === last.y && m <= last.m); ({ y, m } = nextMonth(y, m))) {
    const month = monthKey(y, m);
    const n = nextMonth(y, m);
    const end = Math.min(chicagoMidnight(n.y, n.m) - 1, t);
    const activeAtEnd = new Set(input.memberships.filter((r) => {
      const start = ms(r.startsAt ?? r.createdAt);
      if (!Number.isNaN(start) && start > end) return false;
      if (r.status === 'active') return true;
      return r.status === 'expired' && ms(r.expiredAt) > end;
    }).map((r) => r.membershipId)).size;
    counts.set(month, { month, activeAtEnd, created: 0, renewed: 0, lapsed: 0 });
  }
  for (const e of input.events) {
    const row = counts.get(monthOf(e.at));
    if (!row) continue;
    if (e.type === 'membership.created') row.created++;
    else if (e.type === 'membership.renewed') row.renewed++;
    else row.lapsed++;
  }
  return [...counts.values()];
}

/** The report input from client details (mock repository and tests); the SQL function returns the same shape. */
export function membershipInputOf(details: import('../../domain/clients.ts').ClientDetail[]): MembershipInput {
  const events = details.flatMap((d) => d.timeline);
  const times = events.map((e) => e.at).sort();
  return {
    memberships: details.flatMap((d) => d.memberships.map((m) => ({
      customerId: d.summary.id, membershipId: m.id, status: m.status, planId: null, price: m.price,
      startsAt: m.startsAt, createdAt: null, renewsAt: m.renewsAt, endsAt: m.endsAt, expiredAt: m.expiredAt,
      lastServiceAt: d.summary.lastServiceAt
    }))),
    events: events.filter((e): e is typeof e & { type: MembershipInput['events'][number]['type'] } =>
      e.type === 'membership.created' || e.type === 'membership.renewed' || e.type === 'membership.expired').map((e) => ({ type: e.type, at: e.at })),
    since: times[0] ?? null,
    asOf: times.at(-1) ?? null
  };
}
