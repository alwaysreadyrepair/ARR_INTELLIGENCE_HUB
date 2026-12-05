import type { APIRoute } from 'astro';
import { createAuth } from '../../lib/auth.ts';
import { writeLoginFlow } from '../../lib/cookies.ts';

export const POST: APIRoute = async ({ request, cookies, url, redirect }) => {
  if (request.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
  const auth = createAuth(process.env);
  if (!auth) return redirect('/sign-in?error=unavailable', 303);
  if (url.origin !== auth.origin) return new Response('Forbidden', { status: 403 });

  const form = await request.formData().catch(() => null);
  const next = form?.get('next');
  const signIn = auth.beginSignIn(typeof next === 'string' ? next : '/');
  writeLoginFlow(cookies, url, signIn.flow);
  return redirect(signIn.url, 303);
};
