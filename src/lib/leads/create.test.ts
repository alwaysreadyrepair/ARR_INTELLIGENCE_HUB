import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canManageLeads, createLead, parseLeadForm, type Lead, type LeadStore } from './create.ts';

const id = '2026-12-06T18:00:00.000Z_9bd63644-6c3c-410d-a4b4-9d995859c11e';
const draft = { id, name: 'Example Lead', email: 'lead@example.test', phone: '', source: 'hub' as const };
const now = new Date('2026-12-06T18:00:01Z');

function storage() {
  const rows = new Map<string, Lead>();
  const store: LeadStore = {
    async createOrRead(lead) {
      const saved = rows.get(lead.id) ?? lead;
      rows.set(lead.id, saved);
      return saved;
    },
    async claim(leadId) {
      const saved = rows.get(leadId);
      if (saved?.source !== 'hub' || saved.analytics !== 'pending') return false;
      rows.set(leadId, { ...saved, analytics: 'reserved' });
      return true;
    },
    async begin(leadId) {
      const saved = rows.get(leadId);
      if (saved?.analytics !== 'reserved') return false;
      rows.set(leadId, { ...saved, analytics: 'attempting' });
      return true;
    },
    async recoverable() { return []; },
    async finish(leadId, analytics) {
      const saved = rows.get(leadId);
      assert.ok(saved);
      rows.set(leadId, { ...saved, analytics });
    },
    async recent() { return [...rows.values()]; }
  };
  return { store, rows };
}

test('two requests for the same Hub lead dispatch once, after the save', async () => {
  const { store, rows } = storage();
  let sends = 0;
  async function send() {
    assert.equal(rows.get(id)?.name, draft.name);
    assert.equal(rows.get(id)?.analytics, 'attempting');
    sends++;
  }
  await Promise.all([createLead(store, draft, 'operator', now, send), createLead(store, draft, 'operator', now, send)]);
  assert.equal(sends, 1);
  assert.equal(rows.size, 1);
  assert.equal(rows.get(id)?.analytics, 'accepted');
});

test('website form leads save without invoking the GA4 sender', async () => {
  const { store, rows } = storage();
  const websiteDraft = { ...draft, source: 'website_form' as const };
  await createLead(store, websiteDraft, 'operator', now, async () => assert.fail('website event resent'));
  const replay = await createLead(store, websiteDraft, 'operator', now, async () => assert.fail('website event resent'));
  assert.equal(rows.get(id)?.source, 'website_form');
  assert.equal(replay.analytics, 'skipped');
});

test('a retry after a timeout keeps the saved lead and never makes a second send attempt', async () => {
  const { store, rows } = storage();
  const saved = await createLead(store, draft, 'operator', now, async () => { throw new Error('socket closed'); });
  assert.equal(saved.analytics, 'uncertain');
  const replay = await createLead(store, draft, 'operator', now, async () => assert.fail('retried an ambiguous dispatch'));
  assert.equal(replay.analytics, 'uncertain');
  assert.equal(rows.get(id)?.email, 'lead@example.test');
});

test('an interrupted pending attempt may be claimed when the form is resubmitted', async () => {
  const { store, rows } = storage();
  await createLead(store, draft, 'operator', now);
  assert.equal(rows.get(id)?.analytics, 'pending');
  let sends = 0;
  await createLead(store, draft, 'operator', now, async () => { sends++; });
  assert.equal(sends, 1);
  assert.equal(rows.get(id)?.analytics, 'accepted');
});

test('a failure to save the lead cannot dispatch an event', async () => {
  const { store } = storage();
  store.createOrRead = async () => { throw new Error('store unavailable'); };
  await assert.rejects(createLead(store, draft, 'operator', now, async () => assert.fail('lead was not saved')), /store unavailable/);
});

test('a reused form ID cannot replace a website lead or emit an event for it', async () => {
  const { store, rows } = storage();
  await createLead(store, { ...draft, source: 'website_form' }, 'operator', now);
  await assert.rejects(createLead(store, draft, 'operator', now, async () => assert.fail('website event resent')), /already used/);
  assert.equal(rows.get(id)?.source, 'website_form');
});

test('lead intake requires a distinct source and a valid way to reach the contact', () => {
  const form = new FormData();
  const fill = (values: Record<string, string>) => Object.entries(values).forEach(([key, value]) => form.set(key, value));
  fill({ id, name: '  Example Lead  ', email: ' lead@example.test  ', source: 'unknown' });
  assert.equal(parseLeadForm(form).ok, false);
  fill({ source: 'hub', email: 'not an email' });
  assert.equal(parseLeadForm(form).ok, false);
  fill({ email: ' lead@example.test  ', source: 'website_form' });
  assert.deepEqual(parseLeadForm(form), { ok: true, lead: { ...draft, source: 'website_form' } });
  assert.equal(canManageLeads('viewer'), false);
  assert.equal(canManageLeads('analyst'), false);
  assert.equal(canManageLeads('operator'), true);
  assert.equal(canManageLeads('admin'), true);
});
