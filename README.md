# ARR Intelligence Hub

ARR Heating + Cooling's internal property, market, weather and ingestion dashboard. It answers six questions:

- What property information do we have?
- Where is coverage incomplete or stale?
- What kinds of homes are in each market?
- Which areas have older homes, and so likely older HVAC systems?
- How are heat, cold and severe weather lining up with demand?
- What should we download or refresh next?
- Where does ARR show up when homeowners ask Google, Google Maps and AI assistants for HVAC help?

**The AWS Hub runs on ECS Fargate.** Production builds use Cognito sign-in and read SEO & AEO and Web Traffic
snapshots from private S3. Property sections use the existing Supabase Postgres project. Only local development uses
a stub user. See [docs/RUNBOOK.md](docs/RUNBOOK.md), [docs/USER-GUIDE.md](docs/USER-GUIDE.md) and
[docs/LIMITATIONS.md](docs/LIMITATIONS.md).

This is ARR's central internal tool hub, kept in its own repository. It used to live in the pricing app's monorepo
(`alwaysreadyrepairhvac/arr_instant_pricing`, `apps/intelligence-hub`) and shares no code with it. The pricing app
is one of the Hub's data consumers (see `/projects`).

## Local development

Node ≥ 22.23.4 (Astro 7's floor; `.nvmrc` pins Node 22, so `nvm use` picks it up):

```bash
npm install
npm run dev      # http://localhost:4322 (Astro 7 runs it in the background: `npx astro dev stop` / `status` / `logs`)
npm run test     # lib + mock-repository tests (node --test)
npm run check    # astro check (types)
npm run build    # standalone Astro Node build
npm run preview  # serve the Node build
```

Copy `.env.example` to `.env` for local runtime settings. The [AWS runbook](docs/RUNBOOK.md) covers deploying the
Node container and configuring Cognito and S3.

**Reviewing data states.** In mock mode, append `?simulate=error`, `?simulate=empty` or `?simulate=slow` to any URL to
force that state on every panel. Stale data needs no simulating: the mock Lyons and Worth townships are deliberately
months old, and Will County has never been ingested.

## Routes

| Route | Answers |
|---|---|
| `/` | Overview: KPIs, territory map, housing profile, weather vs. demand, coverage freshness, jobs, quality alerts, activity |
| `/properties` | Search by address/PIN; filter by ZIP, township, year built, sq ft, stories, heating, central air, basement, last HVAC permit, source |
| `/properties/[id]` | One home: facts, manual overrides, source-release history, permits, sales (internal), weather area |
| `/clients` | ARR clients mirrored from Sera (read-only): members, open quotes, paid invoices, failed payments; search by Sera ID, filter by membership and activity |
| `/clients/[id]` | One client: Sera event timeline, appointments, quotes, invoices, memberships; Hub tags for everyone, notes and contact fields only for operators and admins |
| `/clients/analytics` | Client analytics: paid amounts, visits and quotes by week, membership flow, return cohorts, service categories, clients by ZIP and home decade (ZIP views need a Sera contact export) |
| `/clients/members` | Membership retention: tune-ups due this month and next, expiring in 30 and 60 days, lapsed in 90 days, no visit this season, and active/started/renewed/expired by month; Sera ids only until the contact data is loaded; CSV and print; nothing sends |
| `/clients/work` | Work lists: failed payments, quotes waiting 14+ days, memberships renewing in 30 days, members with no visit in 12 months; each row opens the client, the change is made in Sera |
| `/segments` | Saved client-list filters with a live count; operators and admins save and delete them |
| `/markets` | Housing stock by territory: age, size, heating, central air, "older homes with no recent permit" (inputs shown), territory comparison, trends (empty until 2+ snapshots) |
| `/weather` | Demand alerts, HDD/CDD vs. 1991–2020 normal, extreme days, freeze events, precip/snow, NWS alerts, 7-day forecast, daily temps, weather vs. demand (alert days marked) |
| `/coverage` | Coverage by ZIP or township: completeness, freshness, missing-field rates, source year, "Refresh area" → import planner |
| `/imports` | Ingestion jobs: progress, accepted/rejected counts, rejected samples, errors. Controls are read-only in v1. |
| `/imports/new` | Import wizard: county → areas → coverage preview → dry run → start. Steps 1–3 work; dry run and start are disabled. |
| `/quality` | Review queue: duplicates, address-match failures, missing sq ft / year, implausible values, large release-to-release changes |
| `/projects` | API consumers: datasets, territories, key prefix, usage, rate limits, audit history |
| `/seo` | SEO & AEO overview: AI answers naming ARR, Google top-3 share, map-pack share, site issues, biggest rank moves, refresh cost |
| `/seo/visibility` | Position-tracking landscape: visibility, est. traffic and average position with trend and notes, a written "what changed" summary, rankings distribution, top 3/10/20/100 with new/lost, positive/negative impact, SERP features ARR shows in, and short views of competitors, tags, pages, cannibalization and locations |
| `/seo/rankings` | Every tracked search (keyword × city × device): intent, difficulty, positions at both ends of the period, change, visibility, est. and potential traffic, volume (Chicago or US), CPC, ranking URL, who's above us, SERP features; search, status filter, sorting, paging, CSV; keyword-by-city matrix view |
| `/seo/pages` | Landing pages (searches, traffic, average position and volume per ARR URL; new and lost; tracking-tagged URLs flagged) and cannibalization (health trend, cannibal pages, affected searches) |
| `/seo/tags` | Visibility, traffic, average position and volume per keyword tag, with a tag trend chart |
| `/seo/locations` | Devices & locations: desktop vs mobile, each city × device, keyword positions across devices or cities (all / shared / missing / unique) beside the AI answers for the linked prompt |
| `/seo/ai` | AEO: each prompt × engine (ChatGPT, Perplexity, Gemini, Google AI Overview, Google AI Mode): named / cited / not named, the answers, weekly history, who gets named instead, which sites AI cites |
| `/seo/search-console` | Google Search Console: real clicks, impressions, click rate and position for the last 28 days vs the 28 before; weekly clicks over 16 months; brand vs non-brand vs hidden; tracked keywords measured; closest wins (position 4–20); top search terms and pages |
| `/seo/local` | Map-pack grid: a heatmap of ARR's Google Maps position from evenly spaced points over the whole service area, who is listed first, top-3 points per refresh and per city; plus position from each city centre and the three businesses holding the map pack |
| `/seo/listings` | Listings & reviews (replaces Yext): each directory's name, address, phone, website, hours and category against the canonical record, duplicates, Google review count trend, reviews unanswered after 48 hours, rating vs. the top 5 Maps competitors; CSV at `/seo/listings/export.csv` |
| `/seo/keywords` | Search volume (Chicago or US), intent, difficulty, tags, CPC, competition and 12-month seasonality for the tracked keywords |
| `/seo/competitors` | Visibility leaderboard of every domain on the tracked results pages (depth top 3/10/20, directories flagged, potential competitors called out), competition map, rankings distribution, head-to-head per search, the monthly competitor watch (what changed, two months side by side, CSV), and the discovered competitors' US footprint and backlinks |
| `/seo/aeo-tracker` | ARR crawler access, English and Spanish prompt previews, ChatGPT, Claude and Grok citation history, Gemini mentions, answers and CSV |
| `/seo/audit` | Crawl of alwaysreadyrepair.com: findings by severity (AEO-tagged), AI-crawler access, llms.txt, schema coverage, per-page detail |
| `/traffic` | Web Traffic (Cloudflare): visits and page views vs the previous period, referrers (AI assistants flagged), most-read pages, edge requests and cache share, 404s |
| `/traffic/ai` | AI crawlers by company and purpose (training, AI search, live user request), what they read, visits sent back by AI assistants |
| `/settings/alerts` | Internal alert email: sender, `@arrhvac.com` recipients, quiet hours (21:00–07:00 Chicago), the send log and an admin test send. The Hub never emails customers |

Global filters (territory, date range, data source) live in the query string, so every view is linkable and works
without JavaScript. `href()` in `src/lib/filters.ts` carries them between pages.

## Architecture

```
src/
  domain/types.ts          Domain models (Property, PropertyVersion, CoverageArea, WeatherObservation,
                           WeatherForecast, IngestionJob, DataQualityIssue, Project, AuditEvent, DemandMetric, …)
  repositories/
    types.ts               Repository interfaces: the only way pages reach data
    index.ts               getRepositories(env): picks mock / supabase from DATA_SOURCE
    mock/                  In-memory implementations over the mock dataset (+ tests)
  data/mock/               Deterministic synthetic dataset. Imported ONLY by repositories/mock
  lib/                     Pure helpers: load() states, freshness, filters, stats, chart geometry, weather stress
  middleware.ts            Attaches user (stub), repos, request clock, ?simulate to Astro.locals
  components/
    layout/Shell.astro     Sidebar, filter bar, banners, shared chart tooltip
    ui/                    Panel (owns ok/empty/error/stale), Kpi, Status, Skeleton, Icon
    charts/                Server-rendered SVG: Columns, Lines, BarList, Share (no chart library)
    map/TerritoryMap.astro Census ZIP boundaries with coverage shading and property links
    panels/                Self-loading panels used as server islands (WeatherDemand)
  pages/                   One file per route (pages/seo/* for SEO & AEO)
  domain/traffic.ts        Web Traffic models (ZoneDay, VisitDay, CrawlerDay, TrafficSnapshot, …)
  data/traffic/bots.ts     Which crawlers (User-Agent matches) and AI assistants (referrer hosts) Web Traffic picks out
  lib/traffic/             Cloudflare GraphQL client + parsers, bot/referrer classification, roll-ups
  repositories/traffic.ts  The traffic repository over one TrafficSnapshot (mock or S3)
  domain/seo.ts            SEO & AEO models (RankObservation, LocalPackResult, AiAnswer, SiteAudit, SeoSnapshot, …)
  data/seo/targets.ts      What the SEO refresh tracks: cities, keywords, AI prompts, engines, non-competitor domains
  lib/seo/                 Pure SEO helpers: roll-ups (stats), AI-answer matching (match), DataForSEO client + parsers
                           (dataforseo), page/robots/sitemap checks (audit)
  repositories/seo.ts      The SEO repository over one SeoSnapshot (mock or S3)
scripts/seo-refresh.ts     Collects the SEO snapshot: DataForSEO calls + a free crawl of the site
scripts/traffic-refresh.ts Collects the Web Traffic snapshot from Cloudflare's analytics API
```

**Three data families, kept apart.** They come from different systems, refresh on different clocks and answer
different questions:

1. **Property facts** (`Property`, `PropertyVersion`, `CoverageArea`) come from county assessor and permit records.
2. **Weather** (`WeatherObservation`, `WeatherNormal`, `WeatherForecast`, `WeatherAlert`) is stored **once per
   `WeatherArea`** (a NOAA station plus an NWS grid cell). A property carries only `weatherAreaId` and never a copy of
   the weather.
3. **Business demand** (`DemandMetric`) is ARR's calls and leads, from Sera. It is never written onto property or
   weather records.

**Every panel has four states.** Pages call repositories through `load()` (`src/lib/load.ts`), which returns
`ok | stale | empty | error`. `Panel.astro` renders each one. Stale data stays visible under a warning with its age.
Errors show the message and a retry link, so a failing panel never takes down the page. **Loading** is real: the
weather-vs-demand panel is an Astro server island (`server:defer`) whose `Skeleton` fallback shows while it loads.

**Attribution everywhere.** Every data panel footer names its source and says how old the data is. Freshness
thresholds live in one place (`STALE_AFTER_DAYS` in `src/lib/freshness.ts`).

**Honesty rules baked into the UI:**
- No opportunity score. Markets shows a count with its inputs (built before X, no HVAC permit since Y), states that
  it isn't a confirmed equipment age, and links to the matching homes.
- Weather vs. demand reports Pearson r as **correlation** and says it doesn't show causation. It uses two charts on a
  shared time axis, never a dual y-axis.
- "Weather stress" shows its inputs (7-day HDD/CDD vs. the normal for the same days).
- Demand alerts (growth module 2) fire on business thresholds in `src/data/weather/alerts.ts`, not NWS products: a
  forecast low ≤ 10°F within 3 days or 7-day forecast HDD ≥ 130% of normal in the heating season (cold snap), the
  season's first forecast low ≤ 32°F after Sep 1 (first freeze), and highs ≥ 92°F on 2+ days in a row (heat wave).
  Each alert shows the rule that fired, its dates, the forecast load against normal and a checklist; the Hub never
  changes budgets, schedules or stock. `src/lib/weather-alerts.ts` keeps one alert per event and repeats it only when
  the event gets worse (low 5°F colder, high 3°F hotter), and `deliveryTime()` holds emails raised between 9 PM and
  7 AM Chicago time. `dryRun()` replays the rules over past observations; its test uses NOAA's Midway readings from the
  January 2019 cold wave. The weather-vs-demand panel marks the days the rules flag and compares calls per day on
  them with other days, labelled early data.
- Sale prices are labelled internal-only.

**Charts.** Server-rendered SVG with a shared tooltip (`[data-tip]`), a "View as table" disclosure on every chart,
fixed-order categorical colours checked with the dataviz palette validator against the panel surface, and status
colours reserved for status. Tokens are in `src/styles/global.css`.

**Visual system.** A calm charcoal theme (tokens in `src/styles/global.css`), with the ARR logo kept:
- **Depth from a flat surface ladder** (`--bg-0` frame and sidebar → `--bg` page → `--surface-1` card → `--surface-2`
  popover → `--surface-3` selected), never from panel shadows or gradients. The content sits in an inset, rounded panel.
- **Colour means something.** Violet `#a78bfa` for data, focus and the active-nav bar; the one primary action is an
  inverted white button; green and amber only for status and the classification strip. Status pills are a tint of
  their colour with an icon and a label.
- **Type.** Inter for text and numbers; Nunito Sans for page and panel titles; IBM Plex Mono for labels, codes, IDs
  and timestamps. Five sizes (12/13/14/16/24, plus 28 for KPIs), three radii (6/10/pill).
- **Motion.** One easing (`--ease`); page content rises in with a short stagger, off under reduced motion.
- **One targeting motif:** corner brackets (`Panel feature`) on a page's hero element, the territory map.
- Page navigation is underline tabs; filters are chips. Empty states show ghost rows and one sentence.

**Shell and sections.** `src/data/sections.ts` is the one list of sections: it drives the sidebar, the command palette
(Ctrl+K) and the coming-soon route `src/pages/[...soon].astro`. A section with `soon` gets a page that says what it
will do and what it waits on, and shows no data. The sidebar collapses with Ctrl+B and is a drawer on phones.

## SEO & AEO

The `/seo` pages answer where ARR shows up in Google, Google Maps and AI assistants. It's the Hub's fourth data family:
it comes from search and answer engines plus a crawl of our own site, refreshes weekly, and never touches property,
weather or demand records. It has **its own source switch**, `SEO_DATA_SOURCE`, so it can be real while the
property data is still mock:

| `SEO_DATA_SOURCE` | Pages read | Banner |
|---|---|---|
| `mock` (default) | A deterministic synthetic snapshot built from the real targets, with invented `.example` competitors | Mock data |
| `snapshot` | Private S3 or the local snapshot file | none; each panel shows how old the data is |

**Refreshing (weekly).** Browsing never spends money. Only the refresh script calls DataForSEO:

```bash
npm run seo:refresh -- --dry-run      # steps, paid call count, rough cost (~$2.80 at list prices; mobile rankings are ~$0.84 of it)
npm run seo:refresh -- --only=audit   # the free site crawl only, no key needed
npm run seo:refresh -- --only=search-console   # Google Search Console only, free; needs GSC_SERVICE_ACCOUNT
npm run seo:refresh -- --sandbox      # DataForSEO's free sandbox: checks credentials and request shapes
npm run seo:refresh                   # everything: audit, search-console, rankings, local, grid, ai, keywords, competitors
npm run seo:daily                     # rankings only: daily positions for ~$1.70
```

Set `SEO_DATA_SOURCE=snapshot` and `SNAPSHOT_STORE=local` in `.env` for local review. Provider credentials go in
`.env`: `DATAFORSEO_LOGIN` and `DATAFORSEO_PASSWORD` (the API password from the API Access
page), or OpenSEO's `DATAFORSEO_API_KEY` (base64 of `login:password`). A step that fails is reported and skipped,
and the previous refresh's data for it is kept. The snapshot keeps every refresh from the last 35 days, then one per
week back to 26 weeks, so a daily rankings run doesn't push the half-year trend out.

**What each step does.**
- `audit` (free): robots.txt (AI crawlers blocked?), sitemap, `/llms.txt`, then every sitemap page: title, meta
  description, H1, word count, canonical, noindex, JSON-LD types, FAQ content without FAQPage schema, images without
  alt text, duplicate titles. Findings that matter mostly to AI engines are tagged AEO. The crawl then follows
  internal links, so pages missing from the sitemap are found, and reports link structure: pages no other page
  links to (orphans), pages with one internal link, links to broken or redirecting pages, dead external links
  (404/410/5xx only; 403 and timeouts usually mean a bot was refused) and links with no anchor text. Internal links
  are compared without their query string, because on the site a query only pages through CMS lists; those
  paginated lists are read for their links but not audited as pages of their own.
- `search-console` (free): Google Search Console for `GSC_PROPERTY` (`sc-domain:alwaysreadyrepair.com` by default):
  16 months of clicks and impressions by day, plus search terms and pages for the last 28 days and the 28 before.
  Setup, once: create a service account in Google Cloud, enable the Search Console API, download its JSON key, and
  add the account's `client_email` as a user (Restricted is enough) on the property in Search Console. Then set
  `GSC_SERVICE_ACCOUNT` in `.env` to the key's path (or its JSON). Without it a full refresh skips this step and
  keeps the last data; `GSC_PROPERTY` overrides the property, e.g. `https://www.alwaysreadyrepair.com/` for a
  URL-prefix property. Unlike the other steps it isn't merged with history, because Google keeps 16 months itself.
- `rankings`: Google organic for every keyword × city × device (`DEVICES`: desktop and mobile), searched from that
  city, `RANK_DEPTH` results deep. A keyword's own `markets` list narrows its cities. Each row keeps every ARR page
  in the results (cannibalization), the top 20 domains with their positions (competitor visibility), the SERP
  features shown and the ones ARR appears in.
- `local`: Google Maps from each city centre for `LOCAL_KEYWORDS`.
- `grid`: Google Maps from every point of one grid over the service area (`GRID` in `targets.ts`: the cities'
  bounding box plus a margin, 2 miles apart, map zoom 14), for `GRID.keywords`. With today's cities that's 54
  points × 2 keywords = 108 calls, about $0.43 a run. One shared grid, so neighbouring cities don't pay twice.
- `ai`: every prompt to ChatGPT, Perplexity and Gemini (DataForSEO LLM Responses, web search on), as a Google
  search for its AI Overview, and to Google AI Mode. Each answer is matched for ARR and competitor names and citations. Model names come
  from DataForSEO's free catalog first, because an unknown model name fails as a *billed* task.
  Claude is tracked too. With `OPENAI_API_KEY` in `.env`, ChatGPT is asked straight through OpenAI's Responses API,
  and with `ANTHROPIC_API_KEY` Claude is asked straight through the Anthropic API (Claude Opus 5.5, web search,
  server-side fallback to another Claude model if it declines). Both place the web search in Orland Park; models
  are in `AI_DIRECT` or `OPENAI_MODEL` / `ANTHROPIC_MODEL`. Each answer's cost is priced from its tokens and
  searches at the list prices in `AI_DIRECT`. The answer card on `/seo/ai` says
  which API and model answered.
- `keywords`: Google Ads volume, CPC and monthly history for the Chicago market, US volume, and search intent and
  keyword difficulty from DataForSEO Labs.
- `competitors`: the domains that show up most in our top-10 results, minus directories (`NOT_COMPETITORS`), profiled
  with DataForSEO Labs and the backlinks index.

**Targets are data.** Keywords (with `tags` and optional `markets`), cities, devices, prompts (with an optional
`keyword` link) and engines live in `src/data/seo/targets.ts`; dated chart notes in `src/data/seo/notes.ts`. The
reports' CSV downloads are at `/seo/export/<report>.csv` with the page's own query string.

**Visibility.** The tracking reports estimate each search's click share from its position (#1 = 100%, #2 ≈ 34%,
#3 ≈ 26%, page two a few percent: an approximation read off Semrush's per-keyword visibility) and multiply by the
keyword's Chicago volume, split over the cities and devices it's checked in. Average position counts not-ranked as
100. Both are labelled as estimates on every page.

**Honesty rules.** No blended "SEO score": every figure is a count with its denominator. AI share leaves unanswered
checks out of the denominator and says so. Traffic is labelled as DataForSEO's estimate. Prompts are unbranded,
because a prompt that names ARR only tests whether the engine can repeat it.

**Ported code.** `src/lib/seo/match.ts` and `src/lib/seo/dataforseo.ts` are rewritten from
[OpenSEO](https://github.com/every-app/open-seo) (MIT). See `THIRD_PARTY_NOTICES.md`. OpenSEO's app itself (React,
D1, Workflows, accounts, billing, MCP) is not part of the Hub.

## Listings & reviews

`/seo/listings` checks every public listing for ARR's two locations against the canonical record in
`src/data/seo/business-locations.ts` (Orland Park's name and phone, and both locations' hours and category, are marked
unconfirmed until Jason confirms them). It has its own source switch, `LISTINGS_DATA_SOURCE=mock|snapshot`, so mock
listings never show in a deployed build even when SEO data is real.

```
npm run listings:refresh -- --dry-run      # plan and search count (10 searches: 5 per location), no calls
npm run listings:refresh                   # needs SERPAPI_API_KEY; writes .listings/snapshot.json
npm run snapshot -- push listings production
```

The refresh reads public data through SerpApi (Google Maps place and reviews, Yelp, Bing Maps, and a Google Maps HVAC
search for competitors), checks the Free plan before the first search, and records the searches used. Reviews keep the
date, stars and whether ARR replied, never the reviewer's name or text. Directories without an API (Apple Business
Connect, Bing Places when SerpApi finds nothing) are checked by hand monthly and recorded in `MANUAL_LISTING_CHECKS`.
The Hub never edits a listing or replies to a review; Podium still sends review requests. The Google Business Profile
API replaces the SerpApi Google readings once access is granted.

The monthly competitor watch on `/seo/competitors` keeps one entry per month so any two months can be compared. It
watches the named rivals in `src/data/seo/rivals.ts` (seeded from Semrush's organic competitors) plus the most visible competitors
from the SEO data, and records for each: tracked searches it's in and how many alongside ARR, AI answers naming it,
Google rating and reviews (from the listings refresh), and its own homepage and offer/pricing pages (text hash and
offer lines). Meta ads are a link to the Ad Library website, because Meta's Ad Library API only returns political and
issue ads in the US. Run it once a month after the SEO and listings refreshes; it costs nothing:

```
npm run competitors:watch -- --dry-run     # what would change, nothing written
npm run competitors:watch                  # writes .watch/snapshot.json (this month added or replaced)
npm run snapshot -- push watch production
```

## Subscriptions and cost (QuickBooks)

`/settings/billing` watches what ARR pays for software and marketing tools: spend by vendor and month, flags (a payee
not in the vendor register, a charge more than 10% off the expected amount, an annual renewal within 45 days, a charge
after a vendor was cancelled, postings with no vendor, vendors marked "review"), a savings tracker for vendors the
Hub replaces, and the Hub's own running cost so savings are net. Admins only. It has **its own source switch**,
`BILLING_DATA_SOURCE` (`mock` by default, or `snapshot` to read private S3). The logic is in `src/lib/billing/watch.ts`.

**This repository is public**, so real amounts never go in it: the mock is invented, and the register and postings
live only in the private snapshot. Until the QuickBooks API app is approved, build the snapshot from a QuickBooks CSV
export (columns Date, Vendor, Category, Amount; other categories are skipped) and the vendor register, a JSON array
of vendors shaped like `RegisterVendor` in `src/domain/billing.ts`, both kept outside git:

```bash
npm run billing:refresh -- --postings=<export.csv> --register=.billing/register.json   # writes .billing/snapshot.json
npm run snapshot -- push billing production
```

The Hub's running cost comes from the SEO refresh cost records in `.seo/snapshot.json` when it is present. AWS and
SerpApi costs, the daily QuickBooks API sync and the email summary are not built yet.

## Web Traffic (Cloudflare)

The `/traffic` pages show what Cloudflare sees in front of the website. Like SEO, it has **its own source switch**,
`TRAFFIC_DATA_SOURCE` (`mock` by default, or `snapshot` to read private S3). The refresh script calls Cloudflare
Analytics for ARR’s public website.

```bash
npm run traffic:refresh                    # last 30 days: zone traffic, Web Analytics, AI crawlers
npm run traffic:refresh -- --days=90       # a longer window for the daily series
npm run traffic:refresh -- --only=crawlers # some steps only (zone, rum, crawlers)
```

Put `CLOUDFLARE_API_TOKEN` in `.env`: a custom API token with **Zone › Zone › Read**, **Zone › Analytics › Read**,
**Zone › DNS › Read** and **Account › Account Analytics › Read**, scoped to the site's zone and account. The zone is found by name
(`TRAFFIC_ZONE`, default the site domain); `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_WEB_ANALYTICS_SITE_TAG` skip the lookups. Set `TRAFFIC_DATA_SOURCE=snapshot` and
`SNAPSHOT_STORE=local` in `.env` for local review.

**What each step reads.**
- `zone`: daily totals for the zone (`httpRequests1dGroups`): requests, cached, bandwidth, page views, unique IPs,
  threats, 4xx and 5xx. Every request, people and bots.
- `rum`: Cloudflare Web Analytics for the site: visits and page views per day, top pages, top referrers. Browser-only,
  so bots don't count. If Web Analytics isn't on for the site, this step fails and the visit panels say so.
- `crawlers`: requests whose User-Agent matches a bot in `src/data/traffic/bots.ts`, per day and per path, plus the
  top 404s (`httpRequestsAdaptiveGroups`). Cloudflare keeps this detail only a few days on most plans, so the step
  walks back one day at a time and stops where the plan's retention ends.

**When the site isn't proxied.** Zone traffic, crawlers and 404s only count requests that pass through Cloudflare.
If the site's hostnames are DNS-only (grey cloud), as with a site hosted on Webflow, those requests go straight to the
host. The refresh reads the zone's DNS records to detect this (Zone › DNS › Read), and the pages then say so and show
"n/a" for crawler totals instead of near-zero numbers. Web Analytics works either way, because it's a script in the
site's own pages. In mock mode, `?edge=dns-only` previews that state.

Daily series and crawler counts merge into the previous snapshot by date (400 days kept), so a daily run builds
history past Cloudflare's own retention. Top-N lists (pages, referrers, crawled paths, 404s) are the latest window.
AI-assistant visits are a floor: assistants that strip the referrer arrive as direct visits.

## Connecting Supabase

The AWS Hub uses the existing ARR Supabase project with `DATA_SOURCE=supabase`. The integration reads the service-area property snapshot, active ZIPs, coverage view and market profile from their existing endpoints. Property detail uses the existing active ZIP restriction. Cognito admins can request a snapshot refresh through the existing Supabase queue. Hosting changes require no database migrations.

Keep `SUPABASE_SECRET_KEY` and `VISUAL_CROSSING_API_KEY` server-side. The [AWS runbook](docs/RUNBOOK.md) covers credential setup and staging verification.

Weather uses NOAA NCEI station observations and 1991–2020 climate normals for Chicago Midway 3 SW and Romeoville WFO. Forecasts and active alerts come from the National Weather Service. A configured Visual Crossing key selects that provider for observations, forecasts and alerts.

**External sources to wire behind the same interfaces:**
- Demand: Sera (AppointmentsReport / OpportunitiesReport exports until there's an API).
- Property: the Cook County Assessor bulk extract (`npm run county:extract`, from a laptop, since Cook blocks
  datacenter IPs). DuPage and Will need sources. The Will lookup is still a stub in the pricing app.

## Known placeholders

- Listings: the Google Business Profile API isn't connected (needs access), so Google readings come from SerpApi's
  public data and the first live refresh hasn't run. Orland Park's canonical name and phone await Jason.
- `weatherAreas` station and grid ids in `src/data/mock/dataset.ts` are unverified. Resolve the real NWS grid with
  `api.weather.gov/points/{lat},{lon}` before wiring the NWS repository.
- Trends need a monthly snapshot job. The panel shows its empty state until two snapshots exist.
- Demand alert emails wait for the Hub email sender (handoff section 2); until then alerts show as banners on Weather
  and Overview only, and nothing records what was sent.
- Not built yet (needs Sera data): replacement sales by home age, failure rates, average ticket by ZIP, and
  weather event → lead → appointment → sale conversion.
