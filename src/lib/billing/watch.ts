/* Subscription and renewal watch: pure rollups and flags over a BillingSnapshot. Money is summed in whole cents so
 * totals reproduce QuickBooks to the cent. Every flag carries the inputs that raised it. */
import type { BillingCategory, BillingSnapshot, RegisterVendor } from '../../domain/billing.ts';

/** How far a charge may drift from the expected amount before it is flagged. */
export const DRIFT_LIMIT = 0.1;
/** How many days ahead an annual renewal is flagged. */
export const RENEWAL_WINDOW_DAYS = 45;
/** How long a renewal date stays flagged after it passes with no new charge. */
export const RENEWAL_GRACE_DAYS = 30;

const DAY = 86_400_000;
export const cents = (usd: number) => Math.round(usd * 100);
export const dollars = (c: number) => c / 100;
const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const monthOf = (isoDate: string) => isoDate.slice(0, 7);
const dayMs = (isoDate: string) => Date.parse(`${isoDate}T12:00:00Z`);
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Every YYYY-MM from the month of `start` to the month of `end`, inclusive. */
export function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let [y, m] = start.slice(0, 7).split('-').map(Number) as [number, number];
  const last = end.slice(0, 7);
  for (let guard = 0; guard < 240; guard++) {
    const label = `${y}-${String(m).padStart(2, '0')}`;
    out.push(label);
    if (label >= last) break;
    m = m === 12 ? 1 : m + 1;
    if (m === 1) y++;
  }
  return out;
}

/** Finds the register vendor a QuickBooks payee belongs to, ignoring case, spaces and punctuation. */
export function vendorMatcher(register: RegisterVendor[]): (payee: string | null) => RegisterVendor | null {
  const byName = new Map<string, RegisterVendor>();
  for (const v of register) for (const n of [v.name, ...v.qbNames]) byName.set(key(n), v);
  return (payee) => (payee ? byName.get(key(payee)) ?? null : null);
}

export type RowKind = 'registered' | 'unregistered' | 'no-vendor';

export interface VendorRow {
  name: string;
  kind: RowKind;
  vendor: RegisterVendor | null;
  /** The categories this vendor's postings were booked under. */
  categories: BillingCategory[];
  /** Cents per month, aligned with `months`. */
  monthly: number[];
  totalCents: number;
  monthsCharged: number;
  lastCharge: { date: string; cents: number } | null;
}

export interface Rollup {
  months: string[];
  rows: VendorRow[];
  /** Cents per category, over the whole coverage. */
  byCategory: Record<BillingCategory, number>;
  /** Cents per category per month, aligned with `months`. */
  monthlyByCategory: Record<BillingCategory, number[]>;
  totalCents: number;
}

/** Spend per vendor per month. Unmatched payees and postings with no vendor get their own rows, never dropped. */
export function rollup(s: BillingSnapshot): Rollup {
  const months = monthsBetween(s.coverage.start, s.coverage.end);
  const index = new Map(months.map((m, i) => [m, i]));
  const match = vendorMatcher(s.register);
  const rows = new Map<string, VendorRow & { charges: Map<string, number> }>();
  const byCategory: Record<BillingCategory, number> = { 'Software & Apps': 0, 'Advertising & Marketing': 0 };
  const monthlyByCategory: Record<BillingCategory, number[]> = { 'Software & Apps': months.map(() => 0), 'Advertising & Marketing': months.map(() => 0) };
  for (const p of s.postings) {
    const i = index.get(monthOf(p.date));
    if (i === undefined) continue;
    const v = match(p.vendor);
    const kind: RowKind = v ? 'registered' : p.vendor ? 'unregistered' : 'no-vendor';
    const name = v?.name ?? p.vendor?.trim() ?? 'No vendor on the posting';
    const id = `${kind}:${key(name)}`;
    let row = rows.get(id);
    if (!row) {
      row = { name, kind, vendor: v, categories: [], monthly: months.map(() => 0), totalCents: 0, monthsCharged: 0, lastCharge: null, charges: new Map() };
      rows.set(id, row);
    }
    const c = cents(p.usd);
    row.monthly[i]! += c;
    row.totalCents += c;
    row.charges.set(p.date, (row.charges.get(p.date) ?? 0) + c);
    if (!row.categories.includes(p.category)) row.categories.push(p.category);
    byCategory[p.category] += c;
    monthlyByCategory[p.category][i]! += c;
  }
  const out = [...rows.values()].map(({ charges, ...row }) => {
    const last = [...charges.keys()].sort().at(-1);
    return { ...row, monthsCharged: row.monthly.filter((c) => c !== 0).length, lastCharge: last ? { date: last, cents: charges.get(last)! } : null };
  });
  out.sort((a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name));
  return { months, rows: out, byCategory, monthlyByCategory, totalCents: byCategory['Software & Apps'] + byCategory['Advertising & Marketing'] };
}

export type FlagKind = 'new-vendor' | 'drift' | 'renewal' | 'cancelled-charge' | 'no-vendor' | 'review';

export interface Flag {
  kind: FlagKind;
  vendor: string;
  /** One sentence naming the inputs: the amounts, dates and limits that raised the flag. */
  detail: string;
  /** The date that matters: the charge, or the renewal due date. */
  date: string | null;
  cents: number | null;
}

const usdText = (c: number) => `$${(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Everything a person should look at, most urgent first. `today` is an ISO date. */
export function flags(s: BillingSnapshot, today: string): Flag[] {
  const r = rollup(s);
  const out: Flag[] = [];
  const match = vendorMatcher(s.register);
  const now = dayMs(today);

  for (const row of r.rows) {
    if (row.kind === 'unregistered' && row.lastCharge) {
      out.push({ kind: 'new-vendor', vendor: row.name, date: row.lastCharge.date, cents: row.totalCents,
        detail: `${usdText(row.totalCents)} over ${row.monthsCharged} month${row.monthsCharged === 1 ? '' : 's'} from a payee that is not in the vendor register.` });
    }
    if (row.kind === 'no-vendor') {
      out.push({ kind: 'no-vendor', vendor: row.name, date: row.lastCharge?.date ?? null, cents: row.totalCents,
        detail: `${usdText(row.totalCents)} posted to ${row.categories.join(' and ')} with no vendor name, across ${row.monthsCharged} month${row.monthsCharged === 1 ? '' : 's'}.` });
    }
    const v = row.vendor;
    if (!v || !row.lastCharge) continue;
    if (v.expectedUsd != null && v.status !== 'cancelled') {
      // A charge is everything the vendor billed in the month of its latest charge (split charges count once).
      const last = row.monthly[r.months.indexOf(monthOf(row.lastCharge.date))] ?? 0;
      const expected = cents(v.expectedUsd);
      if (expected > 0 && Math.abs(last - expected) > expected * DRIFT_LIMIT) {
        const diff = (last - expected) / expected;
        out.push({ kind: 'drift', vendor: v.name, date: row.lastCharge.date, cents: last,
          detail: `Charged ${usdText(last)} in ${monthOf(row.lastCharge.date)}, ${Math.round(Math.abs(diff) * 100)}% ${diff > 0 ? 'above' : 'below'} the expected ${usdText(expected)} (limit ${DRIFT_LIMIT * 100}%).` });
      }
    }
    if (v.cycle === 'annual' && v.status !== 'cancelled') {
      const due = new Date(dayMs(row.lastCharge.date));
      due.setUTCFullYear(due.getUTCFullYear() + 1);
      const days = Math.round((due.getTime() - now) / DAY);
      if (days <= RENEWAL_WINDOW_DAYS && days >= -RENEWAL_GRACE_DAYS) {
        out.push({ kind: 'renewal', vendor: v.name, date: isoDay(due.getTime()), cents: row.lastCharge.cents,
          detail: days >= 0
            ? `Annual renewal due ${isoDay(due.getTime())} (in ${days} day${days === 1 ? '' : 's'}), based on the last annual charge of ${usdText(row.lastCharge.cents)} on ${row.lastCharge.date}.`
            : `Annual renewal was due ${isoDay(due.getTime())} (${-days} day${days === -1 ? '' : 's'} ago) with no new charge yet; the last was ${usdText(row.lastCharge.cents)} on ${row.lastCharge.date}.` });
      }
    }
    if (v.status === 'review') {
      out.push({ kind: 'review', vendor: v.name, date: row.lastCharge.date, cents: row.totalCents,
        detail: `Marked "review": ${usdText(row.totalCents)} in the period, last charged ${row.lastCharge.date}. Label it keep, replacing or cancelled.` });
    }
  }

  for (const p of s.postings) {
    const v = match(p.vendor);
    if (v?.status === 'cancelled' && (!v.cancelledOn || p.date > v.cancelledOn)) {
      out.push({ kind: 'cancelled-charge', vendor: v.name, date: p.date, cents: cents(p.usd),
        detail: `Charged ${usdText(cents(p.usd))} on ${p.date}${v.cancelledOn ? `, after it was cancelled on ${v.cancelledOn}` : ', but it is marked cancelled'}.` });
    }
  }

  const order: FlagKind[] = ['cancelled-charge', 'renewal', 'new-vendor', 'drift', 'no-vendor', 'review'];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (b.date ?? '').localeCompare(a.date ?? ''));
}

export interface SavingsRow {
  vendor: RegisterVendor;
  /** Average cents per month over the coverage, months with no charge included. */
  monthlyCents: number;
}

/** Vendors the Hub replaces, with what each costs per month on average. */
export function savings(s: BillingSnapshot): SavingsRow[] {
  const r = rollup(s);
  return r.rows
    .filter((row) => row.vendor && (row.vendor.status === 'replacing' || row.vendor.status === 'cancelled') && row.vendor.hubModule)
    .map((row) => ({ vendor: row.vendor!, monthlyCents: Math.round(row.totalCents / r.months.length) }));
}

/** The Hub's own provider costs per month, in cents, aligned with `months`. */
export function hubCostByMonth(s: BillingSnapshot, months: string[]): number[] {
  return months.map((m) => s.hubCosts.filter((h) => h.month === m).reduce((sum, h) => sum + cents(h.usd), 0));
}

