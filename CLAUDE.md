# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

ARR Intelligence Hub: ARR Heating + Cooling's central internal tool hub. Property, market, weather, ingestion and SEO/AEO dashboards. The Hub runs on ECS Fargate with Cognito and S3. Use the AWS runbook in `docs/RUNBOOK.md`. `README.md` is the reference (routes table, SEO refresh steps, the "Connecting Supabase" plan, known placeholders); `docs/INTELLIGENCE-HUB-DATA-PLATFORM.md` and `docs/adr/` hold the Phase 2 property-data plan.

It was split out of the pricing app's monorepo (`alwaysreadyrepairhvac/arr_instant_pricing`, `apps/intelligence-hub`) and shares no code with it. The county connectors, address normalizer and Supabase loaders the Phase 2 doc mentions still live in that repo.

## Commands

Node ≥ 22.23.4 (Astro 7 refuses to start below it; `.nvmrc` says 22). CI (`.github/workflows/ci.yml`) runs `npm test`, `npm run check` and `npm run build` on every push; run all three before calling work done.

```
npm install
npm run dev        # http://localhost:4322 (port pinned); Astro 7 detaches it: `npx astro dev stop|status|logs`
npm test           # node --test over src/**/*.test.ts (lib, SEO, mock repositories)
npm run check      # astro check (types)
npm run build      # standalone Astro Node build
npm run preview    # serve the Node build on the local port

# One test file, optionally filtered by test name:
node --experimental-strip-types --no-warnings=ExperimentalWarning --test --test-name-pattern="freshness" src/lib/lib.test.ts

npm run seo:refresh -- --dry-run        # SEO & AEO refresh plan and paid-call cost; drop --dry-run to run it (spends money)
npm run seo:refresh -- --only=audit     # free site crawl only, no credentials needed
npm run seo:refresh -- --sandbox        # DataForSEO's free sandbox: checks credentials and request shapes
npm run traffic:refresh                 # Cloudflare traffic, Web Analytics, AI crawlers -> .traffic/snapshot.json (free, read-only)
```

Tests run TypeScript directly through Node's type stripping, so relative imports use explicit `.ts` extensions and code under test can't use TS-only runtime syntax (enums, namespaces, parameter properties).

Env: local Node processes load `.env`. For real report files locally set `SNAPSHOT_STORE=local` with the appropriate source switch. ECS sets Cognito and S3 settings. Provider credentials belong in Secrets Manager for scheduled jobs.

## Architecture

- Astro SSR on the standalone Node adapter. Global filters (territory, date range, data source) live in the query string, so pages work without JS; `href()` in `src/lib/filters.ts` carries them between pages.
- **Data flow:** `src/middleware.ts` attaches the user, `Astro.locals.repos` (from `getRepositories(env)` in `src/repositories/index.ts`), the request clock and `?simulate` to every request. Pages call repository methods (interfaces in `src/repositories/types.ts`) wrapped in `load()` (`src/lib/load.ts`), which returns `ok | stale | empty | error`; `Panel.astro` renders each state so a failing panel never takes down the page. Stale thresholds live only in `STALE_AFTER_DAYS` (`src/lib/freshness.ts`). The weather-vs-demand panel is a server island (`server:defer`) with a `Skeleton` fallback.
- Local development defaults to mock data in `src/data/mock/`, imported only by `src/repositories/mock/`. Mock mode supports `?simulate=error|empty|slow`.
- `DATA_SOURCE=supabase` reads the existing property, market and coverage endpoints with the server-side Supabase key. A connection error appears in the affected panels. See “Connecting Supabase” in the README.
- Data families stay in separate models and are never copied onto each other: property facts, weather (stored once per `WeatherArea`; a property only carries `weatherAreaId`), Sera demand, SEO, and web traffic.
- **SEO & AEO.** `SEO_DATA_SOURCE=mock|snapshot` selects local mock data or a snapshot. S3 serves the published report. `npm run seo:refresh` collects the data.
- **Web Traffic.** `TRAFFIC_DATA_SOURCE=mock|snapshot` selects the traffic snapshot. Cloudflare Analytics measures the public website.
- **Subscriptions and cost.** `BILLING_DATA_SOURCE=mock|snapshot` selects the billing snapshot (QuickBooks postings + vendor register). The repo is public: real amounts live only in the snapshot, never in mock data or tests.
- `src/middleware.ts` verifies a Cognito access token and maps Cognito groups to Hub roles. The local `astro dev` stub is for localhost. `src/lib/access.ts` controls public paths and hides mock data in deployed builds. Cognito admins can request a property snapshot refresh through the existing Supabase queue.
- Charts are server-rendered SVG (`src/components/charts/`), no chart library, with a shared `[data-tip]` tooltip and a "View as table" disclosure on every chart. Tokens in `src/styles/global.css` (README "Visual system"): use the surface ladder, `--fs-*` sizes and `--radius*` tokens rather than raw values; no shadows or gradients on panels; colour only for status, data series, focus and the active-nav bar; IBM Plex Mono (`.label`, `.mono`) for labels, codes and timestamps, Nunito Sans (`--font-display`) for `h1`/`h2`; `Panel feature` (corner brackets) on at most one hero element per page.
- Sections live in `src/data/sections.ts`, which drives the sidebar, the command palette and the coming-soon catch-all `src/pages/[...soon].astro`. To add an unbuilt section, add an entry with `soon`; to ship it, add the page and drop `soon`. Coming-soon pages show no data, so `canShow` lets them through when mock is hidden.

## Honesty rules (product requirements, not style)

- Every data panel footer names its source and the data's age.
- No composite scores: no opportunity score on Markets, no blended SEO score. Show counts with their inputs and denominators.
- Weather vs. demand is labelled correlation (Pearson r), not causation, on two charts sharing a time axis, never a dual y-axis.
- Sale prices are labelled internal-only; traffic figures are labelled as DataForSEO estimates; AI prompts stay unbranded.

Anything customer-facing must follow the ARR brand: load the `arr-bible`/`arr-brand` skills.
