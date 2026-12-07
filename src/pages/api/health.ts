import type { APIRoute } from 'astro';
import { checkCookCountyCatalog } from '../../lib/cook-county-search.ts';

/* Keep a container with a missing required catalog out of the load balancer. */
export const GET: APIRoute = () => {
  const catalog = process.env.COOK_COUNTY_CATALOG_PATH;
  const ok = !catalog || checkCookCountyCatalog(catalog);
  return Response.json({ ok }, { status: ok ? 200 : 503 });
};
