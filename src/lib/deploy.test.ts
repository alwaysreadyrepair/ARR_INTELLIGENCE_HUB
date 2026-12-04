import test from 'node:test';
import assert from 'node:assert/strict';
import { deployProblems } from './deploy.ts';

const good = () => ({ domain: 'hub.example', cert: 'arn:aws:acm:us-east-2:1:certificate/x', vars: { SUPABASE_URL: 'https://x', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' } as Record<string, string> });
const check = (e: object) => deployProblems({ production: e }, 'production').length;

test('a complete stage passes; each gap blocks', () => {
  assert.equal(check(good()), 0);
  assert.equal(deployProblems({}, 'production').length, 1);
  assert.equal(check({ ...good(), domain: 'REPLACE_ME' }), 1);
  assert.equal(check({ ...good(), cert: 'REPLACE_ME' }), 1);
  assert.equal(check({ ...good(), vars: { ...good().vars, SUPABASE_URL: 'REPLACE_ME' } }), 1);
  assert.equal(check({ ...good(), vars: { ...good().vars, X: 'sb_secret_x' } }), 1);
  assert.equal(check({ ...good(), vars: { ...good().vars, SUPABASE_PUBLISHABLE_KEY: 'eyJservicerole' } }), 2);
  assert.equal(check({ ...good(), vars: { ...good().vars, HIDE_MOCK: 'false' } }), 1);
});
