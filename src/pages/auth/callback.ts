import type { APIRoute } from 'astro';
import { safeNext } from '../../lib/access.ts';
import { createAuth, matchesLoginState } from '../../lib/auth.ts';
import { clearLoginFlow, readLoginFlow, writeTokens } from '../../lib/cookies.ts';

// Astro falls back to GET for HEAD, but a probe must never exchange the one-time code.
export const HEAD: APIRoute = () => new Response(null, { status: 405, headers: { Allow: 'GET' } });

export const GET: APIRoute = async ({ cookies, url, redirect }) => {
  const auth = createAuth(process.env);
  if (!auth) return redirect('/sign-in?error=unavailable', 303);
  if (url.origin !== auth.origin) return new Response('Forbidden', { status: 403 });

  const flow = readLoginFlow(cookies, url);
  const [state, duplicateState] = url.searchParams.getAll('state');
  if (!flow || !state || duplicateState !== undefined || !matchesLoginState(flow, state)) {
    return redirect('/sign-in?error=invalid', 303);
  }
  clearLoginFlow(cookies, url);

  const next = safeNext(flow.next);
  const back = (error: string) => redirect(`/sign-in?error=${error}&next=${encodeURIComponent(next)}`, 303);
  const [code, duplicateCode] = url.searchParams.getAll('code');
  if (!code || duplicateCode !== undefined || url.searchParams.has('error')) return back('invalid');
  const grant = await auth.signIn(code, state, flow);
  if (grant.status === 'forbidden') return back('role');
  if (grant.status !== 'ok') return back(grant.status);

  writeTokens(cookies, url, grant.tokens);
  return redirect(next, 303);
};
