import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createHash } from 'node:crypto';
import { ambiguousPath, canShow, isPublic, landing, safeNext } from './access.ts';
import * as loginCookies from './cookies.ts';
import { createAuth, resolveSession, type Auth } from './auth.ts';
import { ROLES, userFromClaims } from './session.ts';
import * as callback from '../pages/auth/callback.ts';

const mixed = { base: 'mock', seo: 'snapshot', traffic: 'snapshot', listings: 'mock', billing: 'snapshot' };

test('only the sign-in routes and health are public', () => {
  for (const p of ['/sign-in', '/sign-in/', '/auth/sign-in', '/auth/callback', '/auth/sign-out', '/api/health']) assert.equal(isPublic(p), true, p);
  for (const p of ['/', '/seo', '/properties', '/_server-islands/WeatherDemand', '/api/anything', '/sign-in/x', '/sign-inx', '/nope']) assert.equal(isPublic(p), false, p);
});

test('a HEAD request cannot consume the Cognito login callback', async () => {
  assert.equal(typeof callback.HEAD, 'function');
  const head = await callback.HEAD({} as Parameters<typeof callback.HEAD>[0]);
  assert.equal(head.status, 405);
  assert.equal(head.headers.get('allow'), 'GET');
});

test('paths the router and the rules could read differently are refused', () => {
  for (const p of ['/properties/..%5Csign-in', '/properties/..%5Capi%5Chealth', '/_server-islands/..%5Csign-in', '/a\\b', '/a%255cb', '/a/%2e%2e/b', '/a%2fb', '/a%00', '/%', '/a%25252525255c']) assert.equal(ambiguousPath('https://hub.example' + p), true, p);
  for (const p of ['/', '/seo/', '/seo?next=..%5Cx', '/properties/p-2143', '/%73eo', '/_server-islands/WeatherDemand?e=a%2Fb']) assert.equal(ambiguousPath('https://hub.example' + p), false, p);
});

test('mock sections are hidden, and landing picks the first real one', () => {
  for (const p of ['/', '/properties', '/properties/1', '/markets', '/weather', '/imports/new', '/projects', '/_server-islands/WeatherDemand', '/seox']) assert.equal(canShow(p, mixed, true), false, p);
  for (const p of ['/seo', '/seo/', '/seo/ai', '/traffic/ai']) assert.equal(canShow(p, mixed, true), true, p);
  assert.equal(canShow('/markets', mixed, false), true);
  // Coming-soon and static sections carry no data, so they show; anything under them that isn't listed does not.
  for (const p of ['/campaigns', '/inbox/', '/settings', '/settings/roles', '/integrations']) assert.equal(canShow(p, mixed, true), true, p);
  for (const p of ['/campaigns/1', '/settings/nope', '/integrationsx']) assert.equal(canShow(p, mixed, true), false, p);
  assert.equal(canShow('/seo', { ...mixed, seo: 'mock' }, true), false);
  // Listings has its own source: mock listings stay hidden even when the rest of SEO is real.
  assert.equal(canShow('/seo/listings', mixed, true), false);
  assert.equal(canShow('/seo/listings', { ...mixed, listings: 'snapshot', seo: 'mock' }, true), true);
  // Billing has its own source: real billing shows on a mock property build, mock billing is hidden.
  assert.equal(canShow('/settings/billing', mixed, true), true);
  assert.equal(canShow('/settings/billing', { ...mixed, billing: 'mock' }, true), false);
  assert.equal(landing(mixed, true), '/seo');
  assert.equal(landing({ ...mixed, seo: 'mock' }, true), '/traffic');
  assert.equal(landing({ base: 'mock', seo: 'mock', traffic: 'mock', listings: 'mock', billing: 'mock' }, true), null);
  assert.equal(landing(mixed, false), '/');
});

test('safeNext refuses anything off-site', () => {
  for (const bad of [null, '', 'https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', 'javascript:alert(1)', '/sign-in', '/auth/callback', '/a/..//evil.example']) assert.equal(safeNext(bad), '/', String(bad));
  assert.equal(safeNext('/seo/ai?range=90d'), '/seo/ai?range=90d');
});

const env = {
  COGNITO_ISSUER: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_example',
  COGNITO_DOMAIN: 'https://arr-hub-test.auth.us-east-1.amazoncognito.com',
  COGNITO_CLIENT_ID: 'clientexample',
  HUB_ORIGIN: 'https://hub.example'
};

test('only verified Cognito groups can supply an ARR role', () => {
  for (const role of ROLES) {
    assert.deepEqual(userFromClaims({ sub: 'u', username: 'arr-user', 'cognito:groups': [role] }),
      { id: 'u', name: 'arr-user', role, stub: false });
  }
  for (const c of [
    { sub: 'u' }, { sub: 'u', app_metadata: { hub_role: 'admin' } }, { sub: 'u', 'cognito:groups': ['root'] },
    { sub: 'u', 'cognito:groups': 'admin' }, { 'cognito:groups': ['admin'] }
  ]) assert.equal(userFromClaims(c), null);
  assert.equal(userFromClaims({ sub: 'u', 'cognito:groups': ['viewer', 'admin'] })?.role, 'admin');
  const id = '2b9c5cb7-8b83-49af-8820-2c0c1a7a56fe';
  assert.equal(userFromClaims({ sub: id, username: id, 'cognito:groups': ['viewer'] })?.name, 'ARR team member');
});

test('auth refuses unsafe or mismatched provider and Hub origins', () => {
  assert.ok(createAuth(env));
  for (const bad of [
    {}, { ...env, COGNITO_ISSUER: 'http://cognito-idp.us-east-1.amazonaws.com/us-east-1_example' },
    { ...env, COGNITO_ISSUER: 'https://other.example/us-east-1_example' },
    { ...env, COGNITO_DOMAIN: env.COGNITO_DOMAIN + '/oauth2/token' },
    { ...env, COGNITO_DOMAIN: 'https://example.auth.us-west-2.amazoncognito.com' },
    { ...env, COGNITO_CLIENT_ID: 'wrong/client' },
    { ...env, HUB_ORIGIN: 'http://hub.example' },
    { ...env, HUB_ORIGIN: 'https://hub.example/auth/callback' }
  ]) assert.equal(createAuth(bad), null);
});

test('managed login binds the registered callback to a unique state, nonce and S256 challenge', () => {
  const auth = createAuth(env)!;
  const start = auth.beginSignIn('/seo/ai?range=90d');
  const another = auth.beginSignIn('//evil.example');
  const url = new URL(start.url);
  assert.equal(url.origin, env.COGNITO_DOMAIN);
  assert.equal(url.pathname, '/oauth2/authorize');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://hub.example/auth/callback');
  assert.equal(url.searchParams.get('client_id'), env.COGNITO_CLIENT_ID);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('scope'), 'openid');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), createHash('sha256').update(start.flow.verifier).digest('base64url'));
  assert.equal(url.searchParams.get('state'), start.flow.state);
  assert.equal(url.searchParams.get('nonce'), start.flow.nonce);
  assert.notEqual(start.flow.state, another.flow.state);
  assert.notEqual(start.flow.nonce, another.flow.nonce);
  assert.notEqual(start.flow.verifier, another.flow.verifier);
  assert.equal(start.flow.next, '/seo/ai?range=90d');
  assert.equal(another.flow.next, '/');
  assert.equal(url.searchParams.has('code_verifier'), false);
});

test('the verifier stays in a short-lived, host-only flow cookie which is cleared after use', () => {
  const { clearLoginFlow, readLoginFlow, writeLoginFlow } = loginCookies;
  assert.equal(typeof writeLoginFlow, 'function');
  type Cookies = Parameters<typeof writeLoginFlow>[0];
  const jar = new Map<string, { value: string; options: Parameters<Cookies['set']>[2] }>();
  const cookies = {
    get: (name: string) => jar.get(name),
    set: (name: string, value: string, options: Parameters<Cookies['set']>[2]) => jar.set(name, { value, options }),
    delete: (name: string) => jar.delete(name)
  } as unknown as Cookies;
  const url = new URL(env.HUB_ORIGIN + '/auth/callback');
  const { flow } = createAuth(env)!.beginSignIn('/seo');
  writeLoginFlow(cookies, url, flow);
  assert.deepEqual(readLoginFlow(cookies, url), flow);
  assert.deepEqual(jar.get('__Host-hub-login')?.options,
    { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 300 });
  clearLoginFlow(cookies, url);
  assert.equal(readLoginFlow(cookies, url), null);
});

async function signingFixture() {
  const good = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(good.publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
  const jwks = () => Response.json({ keys: [jwk] });
  const sign = (claims: Record<string, unknown> = {}, options: { key?: CryptoKey; exp?: number; sub?: string } = {}) =>
    new SignJWT({ token_use: 'access', client_id: env.COGNITO_CLIENT_ID, 'cognito:groups': ['viewer'], iss: env.COGNITO_ISSUER, ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).setSubject(options.sub ?? 'u1')
      .setExpirationTime(Math.floor(Date.now() / 1000) + (options.exp ?? 600)).sign(options.key ?? good.privateKey);
  return { sign, jwks };
}

test('access verification checks a real signature, expiry, token use, client, issuer and group membership', async () => {
  const { sign, jwks } = await signingFixture();
  const evil = await generateKeyPair('RS256');
  const auth = createAuth(env, async (input) => {
    assert.equal(String(input), env.COGNITO_ISSUER + '/.well-known/jwks.json');
    return jwks();
  })!;
  const status = async (t: string) => (await auth.verify(t)).status;
  assert.equal(await status(await sign()), 'ok');
  assert.equal(await status(await sign({}, { exp: -600 })), 'invalid');
  assert.equal(await status(await sign({}, { key: evil.privateKey })), 'invalid');
  assert.equal(await status(await sign({ client_id: 'other-client' })), 'invalid');
  assert.equal(await status(await sign({ iss: 'https://evil.example' })), 'invalid');
  assert.equal(await status(await sign({ token_use: 'id' })), 'invalid');
  assert.equal(await status(await sign({ 'cognito:groups': [] })), 'forbidden');
  assert.equal(await status('garbage'), 'invalid');
});

test('login validates callback state before network calls, then checks ID nonce and access subject', async () => {
  const { sign, jwks } = await signingFixture();
  let body = '';
  let calls = 0;
  let response: Record<string, unknown> = {};
  const auth = createAuth(env, async (input, options) => {
    if (String(input).endsWith('/jwks.json')) return jwks();
    calls++;
    assert.equal(String(input), env.COGNITO_DOMAIN + '/oauth2/token');
    assert.equal(options?.method, 'POST');
    body = String(options?.body);
    return Response.json(response);
  })!;
  const { flow } = auth.beginSignIn('/seo');
  assert.equal((await auth.signIn('code', 'incorrect-state', flow)).status, 'invalid');
  assert.equal((await auth.signIn('code', flow.state, { ...flow, expiresAt: Date.now() - 1 })).status, 'invalid');
  assert.equal(calls, 0);

  response = {
    access_token: await sign(), refresh_token: 'refresh-token', expires_in: 600, token_type: 'Bearer',
    id_token: await sign({ token_use: 'id', aud: env.COGNITO_CLIENT_ID, nonce: 'another-nonce' })
  };
  assert.equal((await auth.signIn('code', flow.state, flow)).status, 'invalid');
  const id = { token_use: 'id', aud: env.COGNITO_CLIENT_ID, nonce: flow.nonce };
  response.id_token = await sign(id, { sub: 'different-user' });
  assert.equal((await auth.signIn('code', flow.state, flow)).status, 'invalid');
  response.id_token = await sign(id);
  assert.equal((await auth.signIn('code', flow.state, flow)).status, 'ok');

  const params = new URLSearchParams(body);
  assert.equal(params.get('grant_type'), 'authorization_code');
  assert.equal(params.get('redirect_uri'), 'https://hub.example/auth/callback');
  assert.equal(params.get('client_id'), env.COGNITO_CLIENT_ID);
  assert.equal(params.get('code_verifier'), flow.verifier);
  assert.equal(params.get('code'), 'code');
});

test('refresh handles both Cognito rotation modes and distinguishes expired grants from outages', async () => {
  let response: Response;
  const auth = createAuth(env, async (_input, options) => {
    const params = new URLSearchParams(String(options?.body));
    assert.equal(params.get('grant_type'), 'refresh_token');
    assert.equal(params.get('client_id'), env.COGNITO_CLIENT_ID);
    assert.equal(params.get('refresh_token'), 'current');
    return response;
  })!;
  const ok = { access_token: 'fresh', expires_in: 600, token_type: 'Bearer' };
  response = Response.json(ok);
  assert.deepEqual(await auth.refresh('current'), { status: 'ok', tokens: { access: 'fresh', refresh: 'current', expiresIn: 600 } });
  response = Response.json({ ...ok, refresh_token: 'rotated' });
  assert.deepEqual(await auth.refresh('current'), { status: 'ok', tokens: { access: 'fresh', refresh: 'rotated', expiresIn: 600 } });
  response = Response.json({ error: 'invalid_grant' }, { status: 400 });
  assert.equal((await auth.refresh('current')).status, 'invalid');
  response = Response.json({ error: 'invalid_client' }, { status: 400 });
  assert.equal((await auth.refresh('current')).status, 'unavailable');
  response = Response.json({}, { status: 429 });
  assert.equal((await auth.refresh('current')).status, 'unavailable');
});

test('sign-out revokes a refresh token and redirects to the registered landing page', async () => {
  let revoked: URLSearchParams | undefined;
  const auth = createAuth(env, async (input, options) => {
    assert.equal(String(input), env.COGNITO_DOMAIN + '/oauth2/revoke');
    assert.equal(options?.method, 'POST');
    revoked = new URLSearchParams(String(options?.body));
    return new Response(null, { status: 200 });
  })!;
  await auth.signOut('refresh-token');
  assert.equal(revoked?.get('token'), 'refresh-token');
  assert.equal(revoked?.get('client_id'), env.COGNITO_CLIENT_ID);
  const location = new URL(auth.logoutUrl);
  assert.equal(location.origin, env.COGNITO_DOMAIN);
  assert.equal(location.pathname, '/logout');
  assert.equal(location.searchParams.get('logout_uri'), 'https://hub.example/sign-in');
  assert.equal(location.searchParams.get('client_id'), env.COGNITO_CLIENT_ID);
});

test('session resolution: refresh once, fail closed, outage is not a sign-out', async () => {
  const user = { id: 'u', name: 'u', role: 'viewer' as const, stub: false };
  const tokens = { access: 'new', refresh: 'r2', expiresIn: 60 };
  let refreshes = 0;
  const auth: Pick<Auth, 'verify' | 'refresh'> = {
    verify: async (t) => (t === 'new' || t === 'good' ? { status: 'ok', user } : t === 'down' ? { status: 'unavailable' } : { status: 'invalid' }),
    refresh: async (t) => { refreshes++; return t === 'r1' ? { status: 'ok', tokens } : t === 'down' ? { status: 'unavailable' } : { status: 'invalid' }; }
  };
  assert.equal((await resolveSession(auth, undefined, undefined)).status, 'invalid');
  assert.equal((await resolveSession(auth, 'good', 'r1')).status, 'ok');
  assert.equal((await resolveSession(auth, 'down', 'r1')).status, 'unavailable');
  assert.equal(refreshes, 0);
  assert.deepEqual((await resolveSession(auth, 'old', 'r1')).tokens, tokens);
  assert.equal((await resolveSession(auth, undefined, 'used')).status, 'invalid');
  assert.equal((await resolveSession(auth, undefined, 'down')).status, 'unavailable');
});
