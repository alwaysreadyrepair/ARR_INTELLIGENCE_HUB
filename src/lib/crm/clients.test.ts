import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mockRepositories } from '../../repositories/mock/index.ts';

const now = new Date('2026-12-07T15:00:00Z');

test('mock clients add up: overview counts match the list, and every profile has a timeline', async () => {
  const { clients } = mockRepositories(now);
  const overview = await clients.overview();
  const all = await clients.search({ pageSize: 200 });
  const rest = await clients.search({ pageSize: 200, page: 2 });
  const summaries = [...all.items, ...rest.items];
  assert.equal(all.total, overview.clients);
  assert.equal(summaries.length, all.total);
  assert.equal(summaries.filter((c) => c.membership === 'active').length, overview.activeMembers);
  assert.equal(summaries.reduce((s, c) => s + c.paidTotal, 0), overview.paidTotal);
  assert.ok(overview.since! <= overview.asOf!);

  const first = summaries[0]!;
  const detail = await clients.get(first.id);
  assert.ok(detail && detail.timeline.length > 0);
  assert.equal(detail.summary.contact, null, 'webhooks carry no contact details');
  assert.equal(await clients.get('cust_doesnotexist'), null);
});

test('client filters and sorting', async () => {
  const { clients } = mockRepositories(now);
  const members = await clients.search({ membership: 'active', sort: 'paid', dir: 'desc', pageSize: 200 });
  assert.ok(members.items.every((c) => c.membership === 'active'));
  assert.ok(members.items.every((c, i, xs) => i === 0 || xs[i - 1]!.paidTotal >= c.paidTotal));
  const failed = await clients.search({ flag: 'failedPayment' });
  assert.ok(failed.items.every((c) => c.failedPayments > 0));
  const one = members.items[0]!;
  const byId = await clients.search({ q: one.id.slice(5, 15) });
  assert.ok(byId.items.some((c) => c.id === one.id));
});

test('contact details are dropped for roles that may not see them', async () => {
  const { forRole } = await import('./clients.ts');
  const c = { id: 'cust_abcdefgh12', contact: { name: 'Pat', email: 'pat@example.com', phone: null } };
  assert.equal(forRole(c, 'viewer').contact, null);
  assert.equal(forRole(c, 'analyst').contact, null);
  assert.deepEqual(forRole(c, 'operator').contact, c.contact);
  assert.deepEqual(forRole(c, 'admin').contact, c.contact);
});

test('weeks start on Monday in Chicago, and cohort returns stay null until observable', async () => {
  const { weekOf, monthOf } = await import('./clients.ts');
  assert.equal(weekOf('2026-11-20T06:00:00Z'), '2026-11-16'); // Friday 00:00 CST
  assert.equal(weekOf('2026-11-23T05:59:00Z'), '2026-11-16'); // Sunday 23:59 CST
  assert.equal(weekOf('2026-11-23T06:00:00Z'), '2026-11-23'); // Monday 00:00 CST
  assert.equal(monthOf('2026-12-01T05:00:00Z'), '2026-11-01'); // still Nov 30 in Chicago

  const { clients } = mockRepositories(now);
  const a = await clients.analytics();
  const o = await clients.overview();
  assert.equal(a.revenue.paidTotal, o.paidTotal);
  assert.equal(a.weeks.reduce((n, w) => n + w.newClients, 0), o.clients);
  const last = a.cohorts.at(-1)!;
  assert.equal(last.returned.m1, null, 'the newest cohort cannot have a 1-month return rate yet');
  assert.ok(a.cohorts.every((c) => c.returned.soFar <= c.clients));
  const zip = await clients.byZip();
  assert.equal(zip.zips.reduce((n, z) => n + z.clients, 0), o.clients);
});
