/// <reference types="astro/client" />
/* Server settings are plain environment variables (src/lib/env.ts): DATA_SOURCE, SEO_DATA_SOURCE, TRAFFIC_DATA_SOURCE,
 * SNAPSHOT_BUCKET, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY (`sb_publishable_…`, safe on the server: row-level security
 * applies), SUPABASE_JWKS_URL, and the dev-only AUTH_MODE (`supabase` turns real sign-in on) and HIDE_MOCK. */
declare namespace App {
  interface Locals {
    user: import('./lib/session.ts').HubUser;
    repos: import('./repositories/types.ts').Repositories;
    /** One clock per request, so every freshness stamp on a page agrees. */
    now: Date;
    /** This request's session check, so a middleware rerun doesn't refresh twice. */
    session?: import('./lib/auth.ts').Check & { tokens?: import('./lib/auth.ts').Tokens };
    /** Mock sections are refused and left out of the nav. */
    hideMock: boolean;
    simulate: import('./lib/load.ts').Simulate;
  }
}
