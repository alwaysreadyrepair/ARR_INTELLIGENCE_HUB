import assert from 'node:assert/strict';
import test from 'node:test';
import { SECURITY_HEADERS } from './access.ts';
import { googleMapsContentSecurityPolicy, isGoogleMapsPage } from './google-maps-policy.ts';

test('only routes with the ZIP map receive Google Maps permissions', () => {
  const origin = 'https://hub.example';
  for (const path of ['/', '/coverage', '/coverage/?area=zip-60462', '/markets', '/properties?view=map&zip=60462']) {
    assert.ok(isGoogleMapsPage(new URL(path, origin)), path);
  }
  for (const path of ['/properties', '/properties?view=list', '/properties/cook-county?view=map', '/sign-in', '/api/health']) {
    assert.ok(!isGoogleMapsPage(new URL(path, origin)), path);
  }
});

test('the Maps policy permits the bootstrap and imagery while retaining the sign-in form policy', () => {
  const base = SECURITY_HEADERS['Content-Security-Policy']!.replace("form-action 'self'", "form-action 'self' https://login.example");
  const policy = googleMapsContentSecurityPolicy(base);
  assert.match(policy, /script-src [^;]*https:\/\/maps\.googleapis\.com/);
  assert.match(policy, /img-src [^;]*https:\/\/khms0\.googleapis\.com/);
  assert.match(policy, /form-action 'self' https:\/\/login\.example/);
  assert.match(policy, /frame-ancestors 'none'/);
});
