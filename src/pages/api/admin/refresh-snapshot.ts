import type { APIRoute } from 'astro';

export const POST: APIRoute = async ({ locals, request, url, redirect }) => {
  if (locals.user.stub || locals.user.role !== 'admin') return Response.json({ ok: false, error: 'Administrator access is required.' }, { status: 403 });
  if (request.headers.get('origin') !== url.origin) return Response.json({ ok: false, error: 'Start the refresh from the Hub.' }, { status: 403 });
  const sync = locals.repos.propertySync;
  if (!sync) return Response.json({ ok: false, error: 'Property snapshot refresh is unavailable.' }, { status: 409 });
  const wantsPage = (request.headers.get('accept') ?? '').includes('text/html');
  try {
    const queued = await sync.queue(locals.user.id);
    if (wantsPage) return redirect(queued.alreadyQueued ? '/imports?refresh=pending' : '/imports?refresh=queued', 303);
    return Response.json({ ok: true, request: queued }, { status: 202 });
  } catch (_error) {
    if (wantsPage) return redirect('/imports?refresh=error', 303);
    return Response.json({ ok: false, error: 'Could not queue the property snapshot refresh.' }, { status: 502 });
  }
};
