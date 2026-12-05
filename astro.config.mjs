import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

if (process.argv.includes('build') && process.env.NODE_ENV && process.env.NODE_ENV !== 'production') {
  throw new Error(`Refusing to build with NODE_ENV=${process.env.NODE_ENV}.`);
}
const configuredOrigin = process.env.HUB_ORIGIN;
const hubUrl = configuredOrigin ? new URL(configuredOrigin) : undefined;
if (hubUrl && (hubUrl.protocol !== 'https:' || hubUrl.origin !== configuredOrigin || hubUrl.port)) {
  throw new Error('HUB_ORIGIN must be an HTTPS origin on the default port without a trailing slash.');
}
const hosts = hubUrl ? [hubUrl.hostname] : ['localhost', '127.0.0.1', '[::1]'];

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  session: false,
  // Use the exact ALB hostname for forwarded HTTPS origin validation.
  security: { allowedDomains: hosts.map((hostname) => ({ hostname })) },
  // Astro 7 changed the default to 'jsx', which drops whitespace between inline elements and can glue words
  // together in the templates. Keep the Astro 5 behaviour.
  compressHTML: true,
  server: { port: 4322 },
  devToolbar: { enabled: false }
});
