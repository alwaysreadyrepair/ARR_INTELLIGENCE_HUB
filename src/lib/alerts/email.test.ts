import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isInternalAddress, memoryAlertLog, parseRecipients, quietHours, sendInternalAlert, type AlertTransport } from './email.ts';

const DAYTIME = new Date('2026-12-08T16:00:00Z'); // 10:00 Chicago
const NIGHT = new Date('2026-12-09T04:30:00Z'); // 22:30 Chicago

function fakeTransport(fail = false) {
  const sent: { to: string[]; subject: string }[] = [];
  const t: AlertTransport = { async send(m) { if (fail) throw Object.assign(new Error('rate exceeded'), { name: 'TooManyRequestsException' }); sent.push(m); return { messageId: `m${sent.length}` }; } };
  return { t, sent };
}

test('only plain @arrhvac.com addresses count as internal', () => {
  assert.ok(isInternalAddress('Jason@ARRHVAC.com'));
  for (const a of ['someone@gmail.com', 'x@mail.arrhvac.com', 'x@arrhvac.com.evil.io', 'x@arrhvac.co', 'Jason <jason@arrhvac.com>', 'arrhvac.com'])
    assert.equal(isInternalAddress(a), false, a);
  assert.deepEqual(parseRecipients('ops@arrhvac.com; Jason@arrhvac.com, ops@arrhvac.com friend@yahoo.com'),
    { internal: ['ops@arrhvac.com', 'jason@arrhvac.com'], refused: ['friend@yahoo.com'] });
});

test('quiet hours run 21:00–07:00 Chicago and say when they end', () => {
  assert.equal(quietHours(DAYTIME).quiet, false);
  const q = quietHours(NIGHT);
  assert.equal(q.quiet, true);
  assert.equal(q.endsAt!.toISOString(), '2026-12-09T13:00:00.000Z');
  assert.equal(quietHours(new Date('2026-07-01T11:59:00Z')).quiet, true, '06:59 CDT');
  assert.equal(quietHours(new Date('2026-07-01T12:00:00Z')).quiet, false, '07:00 CDT');
});

test('one outside recipient refuses the whole send, and it is logged', async () => {
  const { t, sent } = fakeTransport();
  const log = memoryAlertLog();
  const r = await sendInternalAlert({ source: 'test', subject: 'Cold snap', body: 'x' },
    { now: DAYTIME, config: { from: 'hub@arrhvac.com', recipients: 'ops@arrhvac.com, someone@gmail.com' }, transport: t, log });
  assert.equal(r.outcome, 'refused');
  assert.match(r.detail!, /someone@gmail\.com/);
  assert.equal(sent.length, 0);
  assert.deepEqual((await log.recent(5)).map((e) => e.outcome), ['refused']);
  const badFrom = await sendInternalAlert({ source: 'test', subject: 'x', body: 'x' },
    { now: DAYTIME, config: { from: 'hub@example.com', recipients: 'ops@arrhvac.com' }, transport: t, log });
  assert.equal(badFrom.outcome, 'refused');
  assert.equal(sent.length, 0);
});

test('sends in the day, holds in quiet hours, logs failures and missing config', async () => {
  const log = memoryAlertLog();
  const config = { from: 'hub@arrhvac.com', recipients: 'ops@arrhvac.com' };
  const ok = fakeTransport();
  const sent = await sendInternalAlert({ source: 'weather', subject: 'Line 1\nLine 2', body: 'b' }, { now: DAYTIME, config, transport: ok.t, log });
  assert.equal(sent.outcome, 'sent');
  assert.equal(sent.messageId, 'm1');
  assert.equal(ok.sent[0]!.subject, 'Line 1 Line 2', 'no header injection through the subject');
  assert.equal((await sendInternalAlert({ source: 'weather', subject: 's', body: 'b' }, { now: NIGHT, config, transport: ok.t, log })).outcome, 'quiet');
  assert.equal(ok.sent.length, 1);
  const failed = await sendInternalAlert({ source: 'weather', subject: 's', body: 'b' }, { now: DAYTIME, config, transport: fakeTransport(true).t, log });
  assert.equal(failed.outcome, 'failed');
  assert.match(failed.detail!, /TooManyRequests/);
  assert.equal((await sendInternalAlert({ source: 'weather', subject: 's', body: 'b' }, { now: DAYTIME, config: { from: null, recipients: null }, transport: null, log })).outcome, 'unconfigured');
  assert.equal((await log.recent(10)).length, 4);
});
