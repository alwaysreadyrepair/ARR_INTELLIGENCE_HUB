import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLead, newLeadId, recoverLeadDeliveries, websiteContactKeys, type Lead, type LeadStore } from './create.ts';

const now = new Date('2026-12-06T23:00:00.000Z');
const past = new Date(now.valueOf() - 60_000);
const hub = { id: newLeadId(past), name: 'Test Lead', email: 'Lead@Example.test', phone: '+1 312 555 0123', source: 'hub' as const };
const input = (analytics: Lead['analytics']): Lead => ({ ...hub, createdBy: 'fixture', createdAt: past.toISOString(), analytics });

test('the recovery pass reclaims an expired reservation and sends the saved lead only once', async () => {
  let lead = input('reserved');
  let expires = past.valueOf();
  let currentToken = 'abandoned';
  let sends = 0;
  const store: LeadStore = {
    async createOrRead() { return lead; },
    async claim(id, token, time, until) {
      assert.equal(id, lead.id);
      if (lead.analytics !== 'pending' && (lead.analytics !== 'reserved' || expires > time)) return false;
      lead = { ...lead, analytics: 'reserved' };
      expires = until;
      currentToken = token;
      return true;
    },
    async begin(id, token, time) {
      assert.equal(id, lead.id);
      if (lead.analytics !== 'reserved' || currentToken !== token || expires <= time) return false;
      lead = { ...lead, analytics: 'attempting' };
      return true;
    },
    async finish(_id, analytics) { lead = { ...lead, analytics }; },
    async recoverable(time) { return lead.analytics === 'pending' || (lead.analytics === 'reserved' && expires <= time) ? [lead.id] : []; },
    async recent() { return [lead]; }
  };
  const send = async () => { assert.equal(lead.analytics, 'attempting'); sends++; };
  await Promise.all([recoverLeadDeliveries(store, send, () => now.valueOf()), recoverLeadDeliveries(store, send, () => now.valueOf())]);
  await recoverLeadDeliveries(store, send, () => now.valueOf());
  assert.equal(lead.analytics, 'accepted');
  assert.equal(sends, 1);
});

test('re-entry of a website lead under a fresh Hub form returns the registered lead without sending', async () => {
  const website = { ...input('skipped'), id: newLeadId(past), source: 'website_form' as const, websiteSubmissionId: 'recorded-webflow-01' };
  const notCalled = async () => assert.fail('website deduplication touched delivery or listing');
  const store: LeadStore = {
    async createOrRead() { return website; }, claim: notCalled, begin: notCalled,
    recoverable: notCalled, finish: notCalled, recent: notCalled
  };
  const saved = await createLead(store, hub, 'other operator', now, async () => assert.fail('website inquiry sent to GA4 again'));
  assert.equal(saved.id, website.id);
  assert.equal(saved.analytics, 'skipped');
});

test('website contact keys normalize equivalent names and contact details without containing them', () => {
  const keys = websiteContactKeys(hub);
  assert.equal(keys.length, 2);
  assert.deepEqual(keys, websiteContactKeys({ name: ' test  Lead ', email: 'lead@example.test', phone: '312-555-0123' }));
  assert.ok(keys.every(key => /^[a-f0-9]{64}$/.test(key)));
});
