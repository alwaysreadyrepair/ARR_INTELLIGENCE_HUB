import type { APIRoute } from 'astro';
import { createAuth } from '../../lib/auth.ts';
import { clearLoginFlow, clearTokens, readTokens } from '../../lib/cookies.ts';

export const POST: APIRoute = async ({ request, cookies, url, redirect }) => {
  if (request.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
  const auth = createAuth(process.env);
  if (auth && url.origin !== auth.origin) return new Response('Forbidden', { status: 403 });

  const { refresh } = readTokens(cookies, url);
  clearTokens(cookies, url);
  clearLoginFlow(cookies, url);
  if (auth && refresh) await auth.signOut(refresh);
  return redirect(auth?.logoutUrl ?? '/sign-in', 303);
};
