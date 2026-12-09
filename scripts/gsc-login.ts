/* One-time Google sign-in for the Search Console step, for when a service account can't be added to the property.
 *
 *   GSC_OAUTH_CLIENT=~/path/client.json npm run gsc:login
 *
 * GSC_OAUTH_CLIENT is a "Desktop app" OAuth client downloaded from Google Cloud (APIs & Services → Credentials), in a
 * project with the Search Console API enabled. The script prints a Google consent link, waits for the redirect on a
 * local port, and saves the read-only refresh token to ~/.config/arr-hub/gsc-login.json (only your user can read it).
 * Point GSC_SERVICE_ACCOUNT at that file; the refresh then reads Search Console as the person who signed in. */

import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { loginUrl, parseOAuthClient, TOKEN_URL, type AuthorizedUser } from '../src/lib/seo/gsc.ts';

const expand = (p: string) => resolve(p.replace(/^~(?=\/)/, homedir()));
const clientPath = process.env.GSC_OAUTH_CLIENT?.trim();
if (!clientPath) {
  console.error('Set GSC_OAUTH_CLIENT to the Desktop OAuth client JSON from Google Cloud. See the header of this script.');
  process.exit(1);
}
const client = parseOAuthClient(readFileSync(expand(clientPath), 'utf8'));
const out = expand(process.env.GSC_LOGIN_FILE?.trim() || '~/.config/arr-hub/gsc-login.json');

const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const state = randomBytes(16).toString('base64url');

const code = await new Promise<{ code: string; redirect: string }>((done, fail) => {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/') return void res.writeHead(404).end();
    const error = url.searchParams.get('error');
    const got = url.searchParams.get('code');
    const ok = !error && got && url.searchParams.get('state') === state;
    res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/plain; charset=utf-8' }).end(ok ? 'Signed in. You can close this tab.' : `Sign-in failed: ${error ?? 'state mismatch'}`);
    server.close();
    if (ok) done({ code: got, redirect });
    else fail(new Error(`Google sign-in failed: ${error ?? 'state mismatch'}`));
  });
  let redirect = '';
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number };
    redirect = `http://127.0.0.1:${port}`;
    console.log(`Open this link, sign in with a Google account that can open the Search Console property, and allow read-only access:\n\n${loginUrl(client.client_id, redirect, challenge, state)}\n\nWaiting for Google…`);
  });
  setTimeout(() => (server.close(), fail(new Error('Timed out after 10 minutes waiting for the sign-in.'))), 600_000).unref();
});

const res = await fetch(TOKEN_URL, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'authorization_code', code: code.code, redirect_uri: code.redirect, client_id: client.client_id, client_secret: client.client_secret, code_verifier: verifier }),
  signal: AbortSignal.timeout(20_000)
});
const token = (await res.json().catch(() => ({}))) as { refresh_token?: string; error?: string; error_description?: string };
if (!res.ok || !token.refresh_token) {
  console.error(`Google didn't return a refresh token (${res.status}): ${token.error_description ?? token.error ?? 'no refresh_token'}.`);
  process.exit(1);
}

const saved: AuthorizedUser = { type: 'authorized_user', client_id: client.client_id, client_secret: client.client_secret, refresh_token: token.refresh_token };
mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
writeFileSync(out, `${JSON.stringify(saved, null, 2)}\n`, { mode: 0o600 });
chmodSync(out, 0o600);
console.log(`\nSaved to ${out}. Set GSC_SERVICE_ACCOUNT=${out} in .env, then run npm run seo:refresh -- --only=search-console.`);
