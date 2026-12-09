import { defineMiddleware } from 'astro:middleware';
import { getRepositories } from './repositories/index.ts';
import { DEV_USER } from './lib/session.ts';
import { createAuth, resolveSession, type Check, type Tokens } from './lib/auth.ts';
import { clearTokens, readTokens, writeTokens } from './lib/cookies.ts';
import { ambiguousPath, canShow, cleanPath, isLocalHost, isPublic, kindOf, landing, SECURITY_HEADERS } from './lib/access.ts';
import { googleMapsContentSecurityPolicy, isGoogleMapsPage } from './lib/google-maps-policy.ts';
import { createSnapshotReader } from './lib/snapshots.ts';
import { startLeadRecovery } from './lib/leads/runtime.ts';
import type { Simulate } from './lib/load.ts';

const SIMULATE = new Set(['error', 'empty', 'slow']);
const text = (status: number, body: string) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

/* Verify the session, hide mock pages in production, and attach the repositories and request clock.
 * The stub user is restricted to local development. */
export const onRequest = defineMiddleware(async (context, next) => {
  const { locals, url, cookies, request } = context;
  const path = url.pathname;
  const hubOrigin = process.env.HUB_ORIGIN;
  const local = !hubOrigin && isLocalHost(url.hostname);
  const dev = import.meta.env.DEV && local;
  const auth = createAuth(process.env);
  const finish = (res: Response) => {
    const out = new Response(res.body, res);
    // Astro can render the map component after the response headers are set.
    const allowGoogleMaps = locals.user && process.env.GOOGLE_MAPS_API_KEY?.trim() && isGoogleMapsPage(url) &&
      out.ok && out.headers.get('Content-Type')?.startsWith('text/html');
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      if (dev && (k === 'Content-Security-Policy' || k === 'Strict-Transport-Security')) continue; // Vite's dev client needs websockets and eval
      if (k === 'Content-Security-Policy') {
        const policy = auth ? v.replace("form-action 'self'", `form-action 'self' ${auth.providerOrigin}`) : v;
        out.headers.set(k, allowGoogleMaps ? googleMapsContentSecurityPolicy(policy) : policy);
      } else {
        out.headers.set(k, v);
      }
    }
    if (allowGoogleMaps) out.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (cleanPath(path) === '/auth/callback') out.headers.set('Referrer-Policy', 'no-referrer');
    return out;
  };
  if (ambiguousPath(request.url)) return finish(text(400, 'Bad request.'));
  // The matched route and the URL must both be public, so a path they read differently is private.
  const open = isPublic(path) && isPublic(context.routePattern);
  // The ALB target group probes the task over HTTP with an internal Host.
  if (open && path === '/api/health') {
    if (import.meta.env.PROD) startLeadRecovery(process.env);
    return finish(await next());
  }
  if (hubOrigin && url.origin !== hubOrigin) return finish(text(421, 'Unexpected request origin.'));
  if (!hubOrigin && !local) return finish(text(421, 'Unexpected request origin.'));

  const stub = dev && process.env.AUTH_MODE !== 'cognito';
  if (stub) locals.user = DEV_USER;
  else if (!open) {
    if (!auth) return finish(text(503, 'Sign-in is not configured.'));
    const t = readTokens(cookies, url);
    // A 404 can run this twice for one request; reuse the first answer so the refresh token is spent once.
    const s: Check & { tokens?: Tokens } = (locals.session ??= await resolveSession(auth, t.access, t.refresh));
    if (s.tokens) writeTokens(cookies, url, s.tokens);
    if (s.status === 'unavailable') return finish(text(503, 'Sign-in is temporarily unavailable. Try again in a minute.'));
    if (s.status === 'forbidden') return finish(context.redirect('/sign-in?error=role', 303));
    if (s.status === 'invalid') {
      if (t.access || t.refresh) clearTokens(cookies, url);
      const page = request.method === 'GET' && (request.headers.get('accept') ?? '').includes('text/html') && !path.startsWith('/_') && !path.startsWith('/api/');
      return finish(page ? context.redirect(`/sign-in?next=${encodeURIComponent(path + url.search)}`, 303) : text(401, 'Sign in required.'));
    }
    locals.user = s.user;
  }

  locals.repos = getRepositories(process.env, createSnapshotReader(process.env));
  locals.now = new Date();
  const kinds = { base: locals.repos.kind, seo: locals.repos.seo.kind, traffic: locals.repos.traffic.kind, listings: locals.repos.listings.kind, billing: locals.repos.billing.kind };
  locals.hideMock = !dev || process.env.HIDE_MOCK === 'true';
  if (!open && !canShow(path, kinds, locals.hideMock)) {
    const to = landing(kinds, locals.hideMock);
    if (path === '/' && to) return finish(context.redirect(to, 303));
    return finish(text(404, to ? 'Not available: this section has no real data yet.' : 'The Hub has no real data loaded yet. See docs/RUNBOOK.md.'));
  }
  // State simulation is a mock-mode review aid. It never applies to real data.
  const sim = url.searchParams.get('simulate');
  locals.simulate = kindOf(path, kinds) === 'mock' && sim && SIMULATE.has(sim) ? (sim as Simulate) : null;
  return finish(await next());
});
