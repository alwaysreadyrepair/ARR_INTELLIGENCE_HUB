/// <reference types="astro/client" />
declare namespace NodeJS {
  interface ProcessEnv {
    /** Disable the local mock user when testing real sign-in. */
    AUTH_MODE?: string;
    HIDE_MOCK?: string;
    DATA_SOURCE?: string;
    SEO_DATA_SOURCE?: string;
    TRAFFIC_DATA_SOURCE?: string;
    COGNITO_ISSUER?: string;
    COGNITO_DOMAIN?: string;
    COGNITO_CLIENT_ID?: string;
    HUB_ORIGIN?: string;
    GOOGLE_MAPS_API_KEY?: string;
    SNAPSHOT_BUCKET?: string;
    SNAPSHOT_ENVIRONMENT?: string;
    SNAPSHOT_STORE?: string;
  }
}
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
    googleMapsEnabled?: boolean;
    simulate: import('./lib/load.ts').Simulate;
  }
}
