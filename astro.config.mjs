import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// Internal app — no Webflow mount, no base path, no webflow.json. Server-rendered so filters are plain GET params
// and data access stays on the server, where the Supabase repositories will hold their keys.
// A non-production NODE_ENV would build with import.meta.env.DEV on, which is what enables the stub user.
if (process.argv.includes('build') && process.env.NODE_ENV && process.env.NODE_ENV !== 'production') throw new Error(`Refusing to build with NODE_ENV=${process.env.NODE_ENV}.`);
const host = process.env.HUB_HOSTNAME; // set by the Docker build (sst.config.ts) from deploy.json

export default defineConfig({
  output: 'server',
  // A standalone Node server, run in a container on ECS Fargate behind a load balancer (sst.config.ts, Dockerfile).
  adapter: node({ mode: 'standalone' }),
  // Behind the load balancer, Astro only trusts Host and X-Forwarded-Proto for this hostname. Any other Host
  // (the load balancer's health check, a raw IP) is read as localhost, which still needs sign-in in a build.
  security: { allowedDomains: host ? [{ hostname: host, protocol: 'https' }] : [] },
  // The Hub has no images to transform and doesn't use Astro sessions.
  image: { service: { entrypoint: 'astro/assets/services/noop' } },
  session: false,
  // Astro 7 changed the default to 'jsx', which drops whitespace between inline elements and can glue words
  // together in the templates. Keep the Astro 5 behaviour.
  compressHTML: true,
  server: { port: 4322 },
  devToolbar: { enabled: false }
});
