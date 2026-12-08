import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BillingSnapshot, RegisterVendor } from '../../domain/billing.ts';
import { mockBillingSnapshot } from '../../data/mock/billing.ts';
import { flags, monthsBetween, rollup, savings } from './watch.ts';

const vendor = (v: Partial<RegisterVendor> & { name: string }): RegisterVendor => ({
  qbNames: [], purpose: '', owner: null, status: 'keep', cycle: 'monthly', expectedUsd: null, hubModule: null, stage: null, cancelledOn: null, ...v
});
const snap = (register: RegisterVendor[], postings: BillingSnapshot['postings'], end = '2026-08-31'): BillingSnapshot => ({
  version: 1, takenAt: '2026-12-08T12:00:00Z', source: 'mock', coverage: { start: '2025-09-01', end }, register, postings, hubCosts: []
});

test('monthsBetween crosses the year boundary', () => {
  assert.deepEqual(monthsBetween('2025-11-15', '2026-02-01'), ['2025-11', '2025-12', '2026-01', '2026-02']);
});

test('rollup sums to the cent, matches QuickBooks spellings, and keeps unmatched and unnamed postings', () => {
  const register = [vendor({ name: 'Semrush', qbNames: ['SemRush Inc'] })];
  // Sums that drift in floating point: 0.1 + 0.2, and the Sep–Feb Semrush charges.
  const postings: BillingSnapshot['postings'] = [
    ...['2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02'].map((m, i) => (
      { id: `s${i}`, date: `${m}-05`, vendor: i % 2 ? 'SemRush Inc' : 'semrush', category: 'Software & Apps' as const, usd: 610.75 })),
    { id: 'a', date: '2026-03-01', vendor: 'Acme LLC', category: 'Advertising & Marketing', usd: 0.1 },
    { id: 'b', date: '2026-03-02', vendor: null, category: 'Advertising & Marketing', usd: 0.2 }
  ];
  const r = rollup(snap(register, postings));
  assert.equal(r.byCategory['Software & Apps'], 366450);
  assert.equal(r.byCategory['Advertising & Marketing'], 30);
  assert.equal(r.totalCents, 366480);
  assert.deepEqual(r.rows.map((row) => [row.name, row.kind, row.monthsCharged]), [
    ['Semrush', 'registered', 6], ['No vendor on the posting', 'no-vendor', 1], ['Acme LLC', 'unregistered', 1]
  ]);
});

test('the mock raises each flag once, with its inputs', () => {
  const now = new Date('2026-12-08T15:00:00Z');
  const f = flags(mockBillingSnapshot(now), '2026-12-08');
  assert.deepEqual(f.map((x) => [x.kind, x.vendor]), [
    ['cancelled-charge', 'SmartAC'], ['renewal', 'Monday.com'], ['new-vendor', 'Fieldpulse Inc'],
    ['drift', 'Broccoli.Ai'], ['no-vendor', 'No vendor on the posting'], ['review', 'Conduit']
  ]);
  assert.match(f.find((x) => x.kind === 'drift')!.detail, /\$1,050\.00 .* 17% above the expected \$900\.00/);
  assert.match(f.find((x) => x.kind === 'renewal')!.detail, /due 2026-12-28 \(in 20 days\)/);
});

test('an annual renewal is flagged from 45 days before until 30 days after it passes', () => {
  const s = snap([vendor({ name: 'Yext', cycle: 'annual' })], [{ id: '1', date: '2026-03-10', vendor: 'Yext', category: 'Advertising & Marketing', usd: 499 }], '2026-03-31');
  const renewal = (today: string) => flags(s, today).filter((x) => x.kind === 'renewal').length;
  assert.equal(renewal('2027-01-23'), 0);
  assert.equal(renewal('2027-01-24'), 1);
  assert.equal(renewal('2027-04-09'), 1);
  assert.equal(renewal('2027-04-10'), 0);
});

test('savings averages each replaced vendor over every month in the period', () => {
  const rows = savings(mockBillingSnapshot(new Date('2026-12-08T15:00:00Z')));
  assert.deepEqual(rows.map((r) => [r.vendor.name, r.monthlyCents]), [['Semrush', 61667], ['Monday.com', 25000], ['SmartAC', 20000], ['Yext', 4167]]);
});

test('a QuickBooks CSV export becomes postings, skipping other categories and refusing bad rows', async () => {
  const { postingsFromCsv } = await import('./import.ts');
  const csv = 'Date,Vendor,Category,Amount\r\n09/05/2025,"Semrush, Inc",Office Expenses:Software & Apps,"$1,610.75"\r\n2025-09-06,,Advertising & Marketing,(12.00)\r\n2025-09-07,Shell,Fuel,40\r\n';
  assert.deepEqual(postingsFromCsv(csv), { skipped: 1, postings: [
    { id: 'csv-2', date: '2025-09-05', vendor: 'Semrush, Inc', category: 'Software & Apps', usd: 1610.75 },
    { id: 'csv-3', date: '2025-09-06', vendor: null, category: 'Advertising & Marketing', usd: -12 }
  ] });
  assert.throws(() => postingsFromCsv('Date,Vendor,Category,Amount\n2025-09-05,X,Software & Apps,n/a\n'), /Line 2: "n\/a" is not an amount/);
});

test('the snapshot validator accepts the mock and names the first bad posting', async () => {
  const { billingProblem } = await import('../snapshots.ts');
  const s = mockBillingSnapshot(new Date('2026-12-08T15:00:00Z'));
  assert.equal(billingProblem(s), null);
  assert.equal(billingProblem({ ...s, postings: [...s.postings, { ...s.postings[0]! }] }), 'posting mock-1 has an invalid id (duplicate)');
});
