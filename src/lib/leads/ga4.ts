import { randomInt } from 'node:crypto';

export function createGa4LeadSender(env: NodeJS.ProcessEnv, request: typeof fetch = fetch) {
  const measurementId = env.GA4_LEAD_MEASUREMENT_ID?.trim();
  const secret = env.GA4_LEAD_API_SECRET?.trim();
  if (!measurementId && !secret) return undefined;
  if (!measurementId || !/^G-[A-Z0-9]{6,}$/.test(measurementId) || !secret || !env.HUB_ORIGIN) {
    throw new Error('Configure the GA4 lead measurement ID, API secret, and Hub origin together.');
  }

  const endpoint = new URL('https://www.google-analytics.com/mp/collect');
  endpoint.searchParams.set('measurement_id', measurementId);
  endpoint.searchParams.set('api_secret', secret);
  const pageLocation = new URL('/leads', env.HUB_ORIGIN).href;

  return async () => {
    // This offline event has no browser session or CRM identifier to share with Google.
    const clientId = `${randomInt(1, 2 ** 47)}.${randomInt(1, 2 ** 47)}`;
    let response: Response;
    try {
      response = await request(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
        body: JSON.stringify({
          client_id: clientId,
          consent: { ad_user_data: 'DENIED', ad_personalization: 'DENIED' },
          events: [{ name: 'generate_lead', params: { lead_origin: 'arr_hub', page_location: pageLocation } }]
        })
      });
    } catch {
      throw new Error('GA4 lead delivery did not return a response.');
    }
    if (!response.ok) throw new Error(`GA4 lead delivery returned HTTP ${response.status}.`);
  };
}
