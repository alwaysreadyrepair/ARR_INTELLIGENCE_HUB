# SEO tab vs Semrush Position Tracking: what the hub is missing

> **2026-12-08: DataForSEO was removed from the Hub.** References to it below are historical. Keyword demand now
> comes from Search Console, tracking from SerpApi; the Keywords page, the map-pack grid and the backlinks panels are gone.

> **Status (2026-11-19): built.** Every gap below except PDF-by-link, share links and per-user chart notes is now in the
> hub: `/seo/visibility`, `/seo/rankings` (rebuilt), `/seo/pages`, `/seo/tags`, `/seo/locations`, `/seo/competitors`
> (rebuilt), `/seo/keywords` (intent, difficulty, US volume) and CSV at `/seo/export/<report>.csv`. Notes are data in
> `src/data/seo/notes.ts`; PDF is the browser's print-to-PDF (the SEO pages carry print styles). Mobile tracking and
> Google AI Mode are on in `src/data/seo/targets.ts`; the keyword list is still the original 12 (#13 is a data and
> budget decision). Daily runs: `npm run seo:daily`.

Captured 2026-11-19 from Semrush Position Tracking project `23681540_2789403` (alwaysreadyrepair.com, target ZIP 60462 desktop, local volume, Nov 13–19) and compared with the hub's `/seo/*` pages as they are in the source today. Reports read: Landscape, Overview, Rankings Distribution, Tags, Pages, Cannibalization, Competitors Discovery, Devices & Locations, Featured Snippets.

Skipped: **Featured Snippets.** Semrush itself says Google no longer shows them and the report closes Dec 1, 2026.

## The one structural difference

Semrush tracks **116 keywords**, each with the city written into the phrase ("ac repair orland park il"). It checks them from one ZIP (60462), plus a second ZIP (60464) and three AI engines as extra targets, and refreshes **daily**.

The hub tracks **12 generic keywords** ("ac repair"). It searches each one from each of **7 city locations** (84 checks) and refreshes only when someone runs `npm run seo:refresh`.

Both models are valid. Most of the gaps below don't depend on which one you keep, but the scale does: 12 keywords can't produce tag rollups, cannibalization or a meaningful visibility trend.

## How Semrush's Visibility works (derived from the numbers on the page)

- Every #1 keyword shows **0.862%** visibility, which is exactly **1/116**.
- So Visibility = the average, over all tracked keywords, of a click-through weight for the position, with #1 = 100%.
- Implied weights from the Overview table:

  | Position | Weight |
  |---|---|
  | 1 | 100% |
  | 2 | ~34% |
  | 3 | ~26% |
  | 4 | ~22% |
  | 6 | ~11% |
  | 7 | ~10% |
  | 8 | ~10% |
  | 11 | ~5.5% |
  | 12 | ~4% |
  | 20 | ~3% |

- Estimated Traffic is the same weight × search volume.
- The hub can compute both from data it already stores, with no new API calls. The exact curve is still unconfirmed; the Semrush manual would settle it.

## Missing features, ranked

**Cost** is the effect on DataForSEO spend per refresh. **"Parse more"** means the SERP response the hub already pays for has the data, and `parseOrganic` (`src/lib/seo/dataforseo.ts:181`) throws it away. Today it keeps only ARR's first result and the single best competitor above it.

### Tier 1: free (derived, or parse more of SERPs already bought)

| # | Feature | What Semrush shows | Hub today | How to build |
|---|---|---|---|---|
| 1 | **Visibility, Est. Traffic, Avg. Position KPIs + trend** | Three headline numbers with change and a sparkline (15.26% ▲3.08, 1.70, 50.81). The Overview chart can switch between Visibility, Est. Traffic, Avg. Position and Share of Voice. | Only "% of checks in top 3" | Derive from `rankings[]` + `keywords[].searchVolume` with a CTR-weight table. Store per refresh. |
| 2 | **Competitor positions on every tracked keyword** | Visibility leaderboard for 15 competitors with change. Rankings Distribution per domain (Top 3/10/20/100 counts). Up to 5 domains side by side in the keyword table. Competition Map (avg position vs number of keywords). | One `topCompetitor` per row. Competitors page shows US-wide totals and backlinks, not local positions. | Parse every organic item's domain + position into the observation. All the competitor views then come from existing calls. |
| 3 | **Competitors Discovery** | Every domain in the tracked SERPs (3,062) ranked by visibility, keywords and avg position (± spread), with a depth filter (Top 3…Top 100). Per row: add to competitors / hide domain. Flags "potential competitor" (yelp.com, visibility +8.43%). | Discovery is automatic (top 8 by top-10 appearances). Directories like Yelp and Angi are hard-excluded in `NOT_COMPETITORS`. | Same parse as #2. Show directories as their own group instead of dropping them: in Semrush, Yelp outranks ARR (23.5% vs 15.3%). |
| 4 | **Landing pages report** | Per ranking URL: keyword count, est. traffic, avg position, total volume, each with change. New/Lost URL tabs (5 new, 8 lost). | Audit lists pages, but nothing ties rankings to pages | Group rank observations by `url`. Also catches the problem Semrush surfaced: `/?utm_source=gbp…` URLs ranking as separate pages. |
| 5 | **Cannibalization** | Health score (64%, trend) and affected keywords (24/66). Cannibal pages (51/55), each with affected keywords, avg position, traffic and volume. | None | Keep *all* ARR URLs per SERP, not just the first. Flag a keyword when 2+ ARR URLs rank or the ranking URL flips between refreshes. |
| 6 | **"What changed" summary** | Auto-written bullets: improved/declined counts, new/lost in top 3 and top 10, competitor gains, tag drops, page traffic changes, new potential competitor, the other target's drop. Copy-all button. | "Biggest ranking moves" table (top 8) | Build it server-side from the period diff. Plain template sentences; no LLM needed. |
| 7 | **Top 3 / 10 / 20 / 100 tiles with New / Lost; Improved vs declined** | Four counts with new/lost and a mini trend, plus a 30 ▲ / 37 ▼ split | Bucket bar list for the latest refresh only | Diff the latest refresh against the start of the selected period |
| 8 | **Positive / Negative impact lists** | Keywords ranked by visibility gained or lost (+27.02% / −12.23% totals) | None | Falls out of #1 |
| 9 | **SERP features panel** | For each feature (Local pack, AI Overview, Reviews, People also ask, Images, Video, Sitelinks…): keyword count, split into "ARR is in it" / tracked / not tracked. Each one links to a filtered keyword table. | Raw feature codes per row. Only 4 have labels. No ownership or totals. | Parse ownership per feature (ARR in local pack is already parsed; AI Overview citations already parsed). Aggregate per refresh. |
| 10 | **Keyword table you can work with** | Sortable columns, pagination, "Add filter", table settings, Positions / Est. Traffic / Visibility modes. Columns: intent, SERP features, KD %, pot. traffic, pot. growth, position at start and end of period, change, visibility, est. traffic, volume, CPC, URL. | Fixed keyword × city matrix and fixed sorts. No sorting, filtering or paging. | Query-string sort, filter and paging fit the hub's no-JS rule. Volume and CPC are already in `keywords[]`; join them in. |
| 11 | **Date range and period comparison** | Any date range; columns show "Pos. Nov 13" vs "Pos. Nov 19" | Latest vs previous refresh only, and the global date filter is hidden on SEO pages | History is already kept (26 refreshes). Add `?from=&to=` and diff against the closest refresh. |

### Tier 2: needs config work or small extra spend

| # | Feature | What Semrush shows | Hub today | How to build / cost |
|---|---|---|---|---|
| 12 | **Tags** | Many tags per keyword (city-core, city-expansion, money, near-me, symptom, whitespace, cooling, heating…). Tag table with visibility, traffic, avg position and volume, each with change; a tag trend chart; tag filter on every report. | One `service` per keyword | Add `tags: string[]` to `TrackedKeyword` in `src/data/seo/targets.ts`. Tags are data, so this keeps the no-mutations rule. Free. |
| 13 | **More keywords** | 116 tracked | 12 | Data change in `targets.ts`. Cost scales linearly: 84 organic calls now, about 800 for 116 × 7 cities at depth 50. Or switch to Semrush's model of city-in-phrase from one or two ZIPs (about 232 calls). `--dry-run` prices it first. |
| 14 | **Mobile + ZIP-level targets** | Devices & Locations compares targets side by side (60462 vs 60464, desktop/mobile) with Shared / Missing for / Unique for filters, plus a Visibility by Locations map split by Desktop / Mobile / Tablet | Desktop only, city-name locations | Add `device` to the request and the observation. ZIP or coordinate targets via `location_coordinate`. Doubles organic cost for mobile. |
| 15 | **Search intent + keyword difficulty** | Intent letter (C/I/N/T) and KD % per keyword | None | DataForSEO Labs search-intent and bulk keyword-difficulty endpoints, once per keyword set (cheap, rarely changes) |
| 16 | **Google AI Mode as an engine; AI prompts tied to keywords** | Devices & Locations puts ChatGPT, Google AI Mode and Gemini positions beside Google ranks for the same keyword ("Prompt not added. + Add") | 4 engines (ChatGPT, Perplexity, Gemini, AI Overview), with prompts unrelated to keywords | Add a `google_ai_mode` engine (DataForSEO has a Google AI Mode SERP). Optionally add a `keyword` link on `AiPrompt`. |
| 17 | **Local vs national volume toggle** | "Volume: Local" switch | Chicago-only volume | One more search-volume call at US level |
| 18 | **Daily refresh** | Daily data points ("Updated 13 hours ago") | Manual, about weekly | Cloudflare cron once the hub is deployed. A full run is about $1.80 today (README), so daily is about $55/month before any expansion. Rankings-only daily with the rest weekly is cheaper. |

### Tier 3: lower value or conflicts with current rules

| # | Feature | Note |
|---|---|---|
| 19 | Chart notes / annotations ("Notes: Add") | Needs writes, and the hub has no mutations yet. Could start as data in a file (site launches, GBP changes). |
| 20 | PDF, CSV export, Looker Studio, share link | CSV export is easy (a `.csv` route per table). PDF and share wait for auth and deploy. |
| 21 | Potential traffic / growth per keyword ("See potential") | Volume × (CTR at #1 − current CTR). Free once #1 exists. |
| 22 | Position spread (± std dev) per competitor | Free once #2 exists |

## What the hub already does that this Semrush project doesn't

Keep these. Don't trade them away:

- **Map pack grid**: Maps position per keyword × city, plus the top 3 businesses with ratings and reviews.
- **AI answers per prompt**: whether ARR is named or cited, excerpts, cited domains and a weekly history. The Semrush project has AI targets but every prompt shows "Prompt not added".
- **Keyword seasonality**: 12-month demand and peak month.
- **Site audit**: structured data, AI crawler access, llms.txt.
- **Refresh cost tracking.**

## Suggested build order

1. **Data layer first.** Change `parseOrganic` to keep every organic result (domain, URL, position) and per-feature ownership, and add `tags` to keywords. These changes unlock #1–#12 without spending more.
2. **Landscape-style overview.** Visibility / Traffic / Avg Position KPIs, the summary, top-N tiles and impact lists.
3. **New pages.** Competitors visibility and discovery; Pages + Cannibalization.
4. **Keyword table upgrade.** Sort, filter, page, date range.
5. **Then the paid expansions.** More keywords, mobile/ZIP, intent/KD, AI Mode, daily cron.

## Still unknown

- The exact CTR curve Semrush uses (derived approximately above).
- What a keyword row's drill-down shows (SERP snapshot, position history).
- Whether this project has rank-change alerts set up. The hub has nothing comparable.
