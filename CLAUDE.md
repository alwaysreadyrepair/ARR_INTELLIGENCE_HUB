# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

ARR Intelligence Hub: ARR Heating + Cooling's central internal tool hub. Property, market, weather, ingestion and SEO/AEO dashboards. Status is 1.0, not deployed. It runs on AWS (SST: ECS Fargate container behind a load balancer, S3 for snapshots; Supabase stays). Deploy only with `npm run deploy -- staging|production` or `.github/workflows/deploy.yml` (GitHub OIDC → IAM role; docs/RUNBOOK.md). `README.md` is the reference (routes table, SEO refresh steps, the "Connecting Supabase" plan, known placeholders); `docs/INTELLIGENCE-HUB-DATA-PLATFORM.md` and `docs/adr/` hold the Phase 2 property-data plan.

It was split out of the pricing app's monorepo (`alwaysreadyrepairhvac/arr_instant_pricing`, `apps/intelligence-hub`) and shares no code with it. The county connectors, address normalizer and Supabase loaders the Phase 2 doc mentions still live in that repo.

## Commands

Node ≥ 22.23.4 (Astro 7 refuses to start below it; `.nvmrc` says 22). CI (`.github/workflows/ci.yml`) runs `npm test`, `npm run check` and `npm run build` on every push; run all three before calling work done.

```
npm install
npm run dev        # http://localhost:4322 (port pinned); Astro 7 detaches it: `npx astro dev stop|status|logs`
npm test           # node --test over src/**/*.test.ts (lib, SEO, mock repositories)
npm run check      # astro check (types)
npm run build      # Astro build, Node adapter (standalone server; the Dockerfile runs it)
npm run preview    # astro preview of the build, same port
npm run deploy -- staging [--dry-run]   # check deploy.json, test/check/build, then `sst deploy` (needs AWS creds + Docker)
npm run snapshot -- pull|push seo|traffic staging|production   # move a snapshot to/from the stage's S3 bucket

# One test file, optionally filtered by test name:
node --experimental-strip-types --no-warnings=ExperimentalWarning --test --test-name-pattern="freshness" src/lib/lib.test.ts

npm run seo:refresh -- --dry-run        # SEO & AEO refresh plan and paid-call cost; drop --dry-run to run it (spends money)
npm run seo:refresh -- --only=audit     # free site crawl only, no credentials needed
npm run seo:refresh -- --sandbox        # DataForSEO's free sandbox: checks credentials and request shapes
npm run traffic:refresh                 # Cloudflare traffic, Web Analytics, AI crawlers -> .traffic/snapshot.json (free, read-only)
```

Tests run TypeScript directly through Node's type stripping, so relative imports use explicit `.ts` extensions and code under test can't use TS-only runtime syntax (enums, namespaces, parameter properties).

Env: `DATA_SOURCE`, `SEO_DATA_SOURCE`, `TRAFFIC_DATA_SOURCE` and the Supabase settings are per-stage vars in `deploy.json` (locally, `.env`, which `src/lib/env.ts` loads in `astro dev`). Server code reads them via `import { env } from './lib/env.ts'` (middleware and the auth routes); that module also attaches the snapshot store (`src/lib/snapshots.ts`: S3 bucket `SNAPSHOT_BUCKET` deployed, `.seo/` and `.traffic/` files in dev). `astro.config.mjs` trusts Host/X-Forwarded-Proto only for `HUB_HOSTNAME`, which the Docker build gets from `deploy.json`; any other Host reads as localhost. Sessions and the image service are off. DataForSEO credentials for `seo:refresh` go in `.env` (`DATAFORSEO_LOGIN` + `DATAFORSEO_PASSWORD`, or `DATAFORSEO_API_KEY`), and `CLOUDFLARE_API_TOKEN` for `traffic:refresh`.

## Architecture

- Astro SSR on the Node adapter (standalone). Global filters (territory, date range, data source) live in the query string, so pages work without JS; `href()` in `src/lib/filters.ts` carries them between pages.
- **Data flow:** `src/middleware.ts` attaches the user, `Astro.locals.repos` (from `getRepositories(env)` in `src/repositories/index.ts`), the request clock and `?simulate` to every request. Pages call repository methods (interfaces in `src/repositories/types.ts`) wrapped in `load()` (`src/lib/load.ts`), which returns `ok | stale | empty | error`; `Panel.astro` renders each state so a failing panel never takes down the page. Stale thresholds live only in `STALE_AFTER_DAYS` (`src/lib/freshness.ts`). The weather-vs-demand panel is a server island (`server:defer`) with a `Skeleton` fallback.
- v1 runs on mock data (`src/data/mock/`), which **only** `src/repositories/mock/` may import. `?simulate=error|empty|slow` forces states in mock mode only. Some mock staleness is deliberate (Lyons and Worth townships are months old; Will County was never ingested).
- `DATA_SOURCE=supabase` (or any unknown value) deliberately makes every panel error via a rejecting proxy, never silently falling back to mock. The Supabase work is planned step by step in README "Connecting Supabase": aggregations become SQL views/RPCs, one class per repository interface in `src/repositories/supabase/`, `@supabase/server` with the publishable key + RLS (no secret key on the server), and the mock repository tests reused as a contract test.
- Data families stay in separate models and are never copied onto each other: property facts, weather (stored once per `WeatherArea`; a property only carries `weatherAreaId`), Sera demand, SEO, and web traffic.
- **SEO & AEO tab (`/seo/*`)** has its own source switch, `SEO_DATA_SOURCE=mock|snapshot`, independent of `DATA_SOURCE`. Both build one `SeoSnapshot` (`src/domain/seo.ts`); snapshot mode reads the `seo:snapshot` object from the S3 snapshot bucket (in dev, `.seo/snapshot.json`), written by `scripts/seo-refresh.ts` and pushed with `npm run snapshot`. Pages never call DataForSEO, so browsing costs nothing. Targets (cities, keywords, AI prompts) are data in `src/data/seo/targets.ts`; competitors are discovered from the rank results, and mock competitors use `.example` domains. `src/lib/seo/match.ts` and `dataforseo.ts` are ported from OpenSEO (MIT, see `THIRD_PARTY_NOTICES.md`); billed DataForSEO calls are never retried.
- **Web Traffic (`/traffic/*`)** works the same way with `TRAFFIC_DATA_SOURCE=mock|snapshot` and the `traffic:snapshot` object (in dev, `.traffic/snapshot.json`), written by `npm run traffic:refresh` (Cloudflare GraphQL Analytics for the website, which stays on Cloudflare; read-only `CLOUDFLARE_API_TOKEN`) and pushed with `npm run snapshot`. Bots and AI assistants to pick out are data in `src/data/traffic/bots.ts`. When the site's hostnames are DNS-only, crawler totals show n/a; `?edge=dns-only` previews that in mock mode.
- Auth fails closed in `src/middleware.ts`: builds always verify a Supabase token (`src/lib/auth.ts`; role from `app_metadata.hub_role`), and the stub `DEV_USER` exists only in `astro dev` (`AUTH_MODE=supabase` and `HIDE_MOCK=true` in `.env` turn the deployed behaviour on). Path rules are in `src/lib/access.ts`: everything is private unless listed, and builds refuse sections whose source is mock. No mutations. Controls that would write are rendered disabled; when they land, each goes behind auth and an `audit_events` insert.
- Charts are server-rendered SVG (`src/components/charts/`), no chart library, with a shared `[data-tip]` tooltip and a "View as table" disclosure on every chart. Tokens in `src/styles/global.css` (README "Visual system"): use the surface ladder, `--fs-*` sizes and `--radius*` tokens rather than raw values; no shadows or gradients on panels; colour only for status, data series, focus and the active-nav bar; IBM Plex Mono (`.label`, `.mono`) for labels, codes and timestamps, Nunito Sans (`--font-display`) for `h1`/`h2`; `Panel feature` (corner brackets) on at most one hero element per page.
- Sections live in `src/data/sections.ts`, which drives the sidebar, the command palette and the coming-soon catch-all `src/pages/[...soon].astro`. To add an unbuilt section, add an entry with `soon`; to ship it, add the page and drop `soon`. Coming-soon pages show no data, so `canShow` lets them through when mock is hidden.

## Honesty rules (product requirements, not style)

- Every data panel footer names its source and the data's age.
- No composite scores: no opportunity score on Markets, no blended SEO score. Show counts with their inputs and denominators.
- Weather vs. demand is labelled correlation (Pearson r), not causation, on two charts sharing a time axis, never a dual y-axis.
- Sale prices are labelled internal-only; traffic figures are labelled as DataForSEO estimates; AI prompts stay unbranded.

Anything customer-facing must follow the ARR brand: load the `arr-bible`/`arr-brand` skills.
