import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MemberRecord, MembershipInput } from '../../domain/clients.ts';
import { mockRepositories } from '../../repositories/mock/index.ts';
import { chicagoMidnight, currentSeason, membershipReport, monthlyCounts } from './members.ts';

const DAY = 86_400_000;
const member = (customerId: string, extra: Partial<MemberRecord> = {}): MemberRecord => ({
  customerId, membershipId: `mem_${customerId}`, status: 'active', planId: null, price: 189, startsAt: '2026-01-15T15:00:00Z',
  createdAt: null, renewsAt: null, endsAt: null, expiredAt: null, lastServiceAt: null, ...extra
});
const input = (memberships: MemberRecord[], events: MembershipInput['events'] = []): MembershipInput =>
  ({ memberships, events, since: '2026-11-20T14:00:00Z', asOf: '2026-12-08T14:00:00Z' });

test('season openings are local Chicago midnight, and the current season is the last one opened', () => {
  assert.equal(new Date(chicagoMidnight(2026, 9)).toISOString(), '2026-09-01T05:00:00.000Z'); // CDT
  assert.equal(new Date(chicagoMidnight(2026, 3)).toISOString(), '2026-03-01T06:00:00.000Z'); // CST
  assert.equal(currentSeason(new Date('2026-12-08T15:00:00Z')).season, 'heating');
  assert.equal(currentSeason(new Date('2027-04-02T15:00:00Z')).season, 'cooling');
  assert.equal(new Date(currentSeason(new Date('2027-02-01T15:00:00Z')).opened).toISOString(), '2026-09-01T05:00:00.000Z');
});

test('lists: expiring windows, lapsed only without another active membership, no visit since the season opened', () => {
  const now = new Date('2026-12-08T15:00:00Z');
  const t = now.getTime();
  const iso = (d: number) => new Date(t + d * DAY).toISOString();
  const r = membershipReport(input([
    member('a', { renewsAt: iso(10), lastServiceAt: '2026-11-25T16:00:00Z' }),
    member('b', { endsAt: iso(45), renewsAt: iso(5), lastServiceAt: '2026-08-30T16:00:00Z' }),
    member('c', { status: 'expired', expiredAt: iso(-20) }),
    member('d', { membershipId: 'mem_d_old', status: 'expired', expiredAt: iso(-10) }),
    member('d', { membershipId: 'mem_d_new' }),
    member('e', { status: 'expired', expiredAt: iso(-120) })
  ]), now);
  assert.equal(r.activeMembers, 3);
  assert.deepEqual(r.expiring30.map((x) => [x.customerId, x.reason]), [['a', 'Renewal due']]);
  assert.deepEqual(r.expiring60.map((x) => [x.customerId, x.reason]), [['b', 'Ends']], 'an end date wins over the renewal date');
  assert.deepEqual(r.lapsed90.map((x) => x.customerId), ['c']);
  assert.equal(r.noVisitThisSeason.season, 'heating');
  assert.deepEqual(r.noVisitThisSeason.rows.map((x) => x.customerId), ['d', 'b'], 'never seen first, then oldest visit');
  assert.deepEqual(r.tuneUps.months.map((m) => m.season), [null, null], 'December and January are outside both seasons');
  assert.equal(r.tuneUps.rows.length, 0);
});

test('tune-ups due this month and next are listed once per membership and season', () => {
  const r = membershipReport(input([
    member('a', { lastServiceAt: '2026-09-12T16:00:00Z' }),
    member('b', { lastServiceAt: '2026-05-02T16:00:00Z' }),
    member('c')
  ]), new Date('2026-10-15T15:00:00Z'));
  assert.deepEqual(r.tuneUps.months, [{ month: '2026-10-01', season: 'heating' }, { month: '2026-11-01', season: 'heating' }]);
  assert.deepEqual(r.tuneUps.rows.map((x) => x.customerId), ['c', 'b']);
});

test('monthly counts: active at month end and the membership events of each month', () => {
  const months = monthlyCounts(input([
    member('a'),
    member('b', { startsAt: '2026-12-02T15:00:00Z' }),
    member('c', { status: 'expired', expiredAt: '2026-12-03T15:00:00Z' })
  ], [
    { type: 'membership.created', at: '2026-12-02T15:00:00Z' },
    { type: 'membership.renewed', at: '2026-11-28T15:00:00Z' },
    { type: 'membership.expired', at: '2026-12-03T15:00:00Z' }
  ]), new Date('2026-12-08T15:00:00Z'));
  assert.deepEqual(months, [
    { month: '2026-11-01', activeAtEnd: 2, created: 0, renewed: 1, lapsed: 0 },
    { month: '2026-12-01', activeAtEnd: 2, created: 1, renewed: 0, lapsed: 1 }
  ]);
});

test('mock repository: the report’s active count matches the client overview', async () => {
  const now = new Date('2026-12-07T15:00:00Z');
  const { clients } = mockRepositories(now);
  const r = membershipReport(await clients.memberships(), now);
  assert.equal(r.activeMembers, (await clients.overview()).activeMembers);
  assert.ok(r.months.length > 0);
  assert.equal(r.months.at(-1)!.activeAtEnd, r.activeMemberships);
});
