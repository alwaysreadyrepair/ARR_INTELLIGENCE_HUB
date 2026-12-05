import type { AstroCookies } from 'astro';
import { isLocalHost } from './access.ts';
import { LOGIN_LIFETIME, type LoginFlow, type Tokens } from './auth.ts';

/* `__Host-` pins a cookie to this exact host over HTTPS. Only plain-HTTP localhost gets the unprefixed names. */
const secure = (url: URL) => url.protocol === 'https:' || !isLocalHost(url.hostname);
const names = (url: URL) => (secure(url) ? { a: '__Host-hub-at', r: '__Host-hub-rt' } : { a: 'hub-at', r: 'hub-rt' });
const flowName = (url: URL) => secure(url) ? '__Host-hub-login' : 'hub-login';
const options = (url: URL) => ({ httpOnly: true, secure: secure(url), sameSite: 'lax' as const, path: '/' });

export function readTokens(cookies: AstroCookies, url: URL) {
  const n = names(url);
  return { access: cookies.get(n.a)?.value, refresh: cookies.get(n.r)?.value };
}
export function writeTokens(cookies: AstroCookies, url: URL, t: Tokens) {
  const n = names(url), o = options(url);
  cookies.set(n.a, t.access, { ...o, maxAge: t.expiresIn });
  cookies.set(n.r, t.refresh, { ...o, maxAge: 7 * 86_400 });
}
export function clearTokens(cookies: AstroCookies, url: URL) {
  const n = names(url), o = { path: '/', secure: secure(url) };
  cookies.delete(n.a, o);
  cookies.delete(n.r, o);
}

export function writeLoginFlow(cookies: AstroCookies, url: URL, flow: LoginFlow) {
  cookies.set(flowName(url), JSON.stringify(flow), { ...options(url), maxAge: LOGIN_LIFETIME });
}

const randomValue = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);

export function readLoginFlow(cookies: AstroCookies, url: URL): LoginFlow | null {
  const value = cookies.get(flowName(url))?.value;
  if (!value) return null;
  try {
    const flow = JSON.parse(value) as Partial<LoginFlow> | null;
    if (!flow || !randomValue(flow.state) || !randomValue(flow.verifier) || !randomValue(flow.nonce) ||
        typeof flow.next !== 'string' || typeof flow.expiresAt !== 'number' || !Number.isSafeInteger(flow.expiresAt)) return null;
    return { state: flow.state, verifier: flow.verifier, nonce: flow.nonce, next: flow.next, expiresAt: flow.expiresAt };
  } catch {
    return null;
  }
}

export function clearLoginFlow(cookies: AstroCookies, url: URL) {
  cookies.delete(flowName(url), { path: '/', secure: secure(url) });
}
