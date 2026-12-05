import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { APIContext } from 'astro';
import type { HubUser } from './session.ts';
import { POST } from '../pages/api/admin/refresh-snapshot.ts';

function context(user: HubUser, origin: string, queue: (requestedBy: string) => Promise<{ id: string; alreadyQueued: boolean }>): APIContext {
  const url = new URL('https://hub.example.com/api/admin/refresh-snapshot');
  return {
    locals: { user, repos: { propertySync: { queue } } }, url,
    request: new Request(url, { method: 'POST', headers: { origin } })
  } as unknown as APIContext;
}

const admin: HubUser = { role: 'admin', id: 'admin-subject', name: 'ARR staff', stub: false };

test('property refresh refuses viewers, dev sessions, and requests from another origin', async (t) => {
  const queue = t.mock.fn(async () => ({ id: 'unexpected', alreadyQueued: false }));
  const cases = [
    context({ ...admin, role: 'viewer' }, 'https://hub.example.com', queue),
    context({ ...admin, stub: true }, 'https://hub.example.com', queue),
    context(admin, 'https://other.example.com', queue)
  ];
  for (const item of cases) assert.equal((await POST(item)).status, 403);
  assert.equal(queue.mock.callCount(), 0);
});

test('same-origin Cognito administrators are passed to the existing snapshot queue', async (t) => {
  const queue = t.mock.fn(async (_requestedBy: string) => ({ id: 'refresh-123', alreadyQueued: true }));
  const response = await POST(context(admin, 'https://hub.example.com', queue));
  assert.equal(response.status, 202);
  assert.deepEqual(queue.mock.calls[0]?.arguments, ['admin-subject']);
  assert.deepEqual(await response.json(), { ok: true, request: { id: 'refresh-123', alreadyQueued: true } });
});
