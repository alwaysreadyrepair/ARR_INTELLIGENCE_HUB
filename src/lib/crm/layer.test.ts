import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLayerStore } from './layer.ts';
import { canEditLayer, worklistOf } from './clients.ts';
import { DuplicateSegment, WORKLISTS, normalizeTag, segmentCriteria } from '../../domain/clients.ts';
import { buildMockClients } from '../../data/mock/clients.ts';
import { supabaseRepositories } from '../../repositories/supabase.ts';

const me = { id: 'u1', name: 'Ops One' };
const at = new Date('2026-12-08T15:00:00Z');

test('tags and segment criteria are normalized, and anything else is dropped', () => {
  assert.equal(normalizeTag('  VIP  Customer '), 'vip customer');
  assert.equal(normalizeTag('-leading'), null);
  assert.equal(normalizeTag('x'.repeat(33)), null);
  assert.equal(normalizeTag('drop;table'), null);
  assert.deepEqual(segmentCriteria({ membership: 'active', flag: 'bogus', tag: 'VIP', sort: 'paid', page: '3', extra: 'x' }),
    { membership: 'active', tag: 'vip', sort: 'paid' });
});

test('the layer store trims notes, toggles tags once, and refuses duplicate segment names', () => {
  const s = createLayerStore();
  s.addNote('cust_AAAAAAAA', '  call back Tuesday  ', me, at);
  assert.throws(() => s.addNote('cust_AAAAAAAA', '   ', me, at), RangeError);
  s.setTag('cust_AAAAAAAA', 'VIP', true, me, at);
  s.setTag('cust_AAAAAAAA', 'vip', true, me, at);
  s.setTag('cust_BBBBBBBB', 'vip', true, me, at);
  assert.throws(() => s.setTag('cust_AAAAAAAA', 'no;way', true, me, at), RangeError);
  assert.deepEqual(s.layer('cust_AAAAAAAA').notes.map((n) => n.body), ['call back Tuesday']);
  assert.deepEqual(s.tagCounts(), [{ tag: 'vip', clients: 2 }]);
  s.setTag('cust_BBBBBBBB', 'vip', false, me, at);
  assert.deepEqual([...s.tagged('vip')], ['cust_AAAAAAAA']);

  const seg = s.saveSegment('VIP members', { membership: 'active', tag: 'vip' }, me, at);
  assert.throws(() => s.saveSegment(' vip MEMBERS ', {}, me, at), DuplicateSegment);
  assert.equal(s.deleteSegment(seg.id), true);
  assert.equal(s.deleteSegment(seg.id), false);
  assert.deepEqual(s.activity.map((a) => a.action), ['note.added', 'tag.added', 'tag.added', 'tag.removed', 'segment.saved']);
});

test('work lists hold only records that match their rule', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  const details = buildMockClients(now);
  const byId = new Map(details.map((d) => [d.summary.id, d]));
  const DAY = 86_400_000;
  for (const kind of WORKLISTS) {
    for (const x of worklistOf(details, kind, now)) {
      const d = byId.get(x.customerId)!;
      if (kind === 'failedPayment') assert.ok(d.invoices.some((i) => i.id === x.itemId && i.lastPaymentFailedAt && i.status !== 'paid'));
      if (kind === 'staleQuote') assert.ok(Date.parse(x.at!) < now.getTime() - 14 * DAY);
      if (kind === 'renewing') assert.ok(Date.parse(x.at!) <= now.getTime() + 30 * DAY && Date.parse(x.at!) >= now.getTime());
      if (kind === 'membersNoVisit') assert.equal(d.summary.membership, 'active');
    }
  }
  assert.ok(worklistOf(details, 'failedPayment', now).length > 0, 'mock data should exercise the failed-payment list');
});

test('only operators and admins write to the layer, and the dev stub only against mock data', () => {
  assert.equal(canEditLayer({ role: 'analyst', stub: false }, 'supabase'), false);
  assert.equal(canEditLayer({ role: 'operator', stub: false }, 'supabase'), true);
  assert.equal(canEditLayer({ role: 'admin', stub: true }, 'supabase'), false);
  assert.equal(canEditLayer({ role: 'admin', stub: true }, 'mock'), true);
});

test('live layer calls send the author and map a duplicate segment name', async (t) => {
  const env = { DATA_SOURCE: 'supabase', SUPABASE_URL: 'https://arr.example.com', SUPABASE_SECRET_KEY: 'sb_secret_fixture' };
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    calls.push({ path, body: JSON.parse(String(init?.body ?? '{}')) });
    if (path.endsWith('hub_set_client_tag')) return new Response(null, { status: 204 });
    if (path.endsWith('hub_save_segment')) return Response.json({ code: '23505' }, { status: 409 });
    if (path.endsWith('hub_clients_search')) return Response.json({ items: [], total: 0, page: 1, pageSize: 50 });
    return Response.json(null);
  });
  const c = supabaseRepositories(env).clients;
  await c.setTag('cust_AAAAAAAA', 'vip', true, me);
  await c.search({ tag: ' VIP ' });
  await assert.rejects(c.saveSegment('VIP', { tag: 'vip', page: 2 } as never, me), DuplicateSegment);
  assert.deepEqual(calls[0], { path: '/rest/v1/rpc/hub_set_client_tag', body: { p_id: 'cust_AAAAAAAA', p_tag: 'vip', p_on: true, p_author_id: 'u1', p_author: 'Ops One' } });
  assert.equal(calls[1]!.body.p_tag, 'vip');
  assert.deepEqual(calls[2]!.body.p_criteria, { tag: 'vip' });
});
