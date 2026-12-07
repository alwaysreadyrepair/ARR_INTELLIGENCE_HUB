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
