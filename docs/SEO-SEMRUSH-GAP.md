# SEO & AEO tab vs Semrush Position Tracking: gap analysis

Compared on 2026-12-03 against Semrush's Landscape report for project `23681540_2789403` (alwaysreadyrepair.com,
Nov 27 – Dec 3 2026, local volume). The Semrush numbers come from the report page and its own JSON feed
(`/tracking/web-api/reports/overview` and `overview_trend`, 116 keyword rows). Nothing in the Semrush project was changed.

## 1. What the Hub has now (`/seo/*`)

| Tab | Features |
|---|---|
| Overview | AI-answer share per engine, who AI names, biggest ranking moves, fix-first audit items, refresh spend |
| Visibility | visibility trend, "what changed" summary, rankings distribution, top 3/10/20/100 new/lost, positive/negative impact, competitors, tags, landing pages, SERP features, cannibalization, visibility by location |
| Rankings | page-one trend, distribution now, ranking table, keyword × city matrix |
| Pages | landing pages, cannibalization health trend, cannibal pages, affected searches |
| Tags | tag visibility trend, tag table |
| Devices & locations | desktop vs mobile, per-target table, rankings across targets |
| Competitors | visibility leaderboard, competition map (reach × avg position), distribution, head to head, Labs footprint, appearances, referring domains |
| Search Console | real clicks/impressions, closest wins, queries, pages |
| Map pack | geo-grid, leader by grid point, grid trend, by city, city-centre map positions |
| AI answers | prompt × engine (ChatGPT, Claude, Perplexity, Gemini, AI Overview, AI Mode), answers, trend, brands named, cited sites |
| Keywords | seasonal demand, demand by service, keyword table (volume, CPC, KD, intent) |
| Site audit | findings by severity, crawler access (robots, llms.txt, AI bots) |
| Shared | period / city / device / service / tag filters in the URL, CSV export, print/PDF |

The Hub already covers more ground than this Semrush report (AI answers, geo-grid, Search Console and the site audit
have no counterpart on Semrush's Landscape page).

## 2. Formula check: Hub math on Semrush's own rows

Every Landscape headline was recomputed from Semrush's 116 per-keyword rows using the Hub's rules
(`src/lib/seo/tracking.ts`): not ranked counts as 100, and a page's visibility is the average click share.

| Metric (Dec 3, vs Nov 27) | Semrush shows | Recomputed | Match |
|---|---|---|---|
| Visibility | 16.29% (start 14.40%) | 16.29% (14.40%) with Semrush's curve; 16.30% (14.50%) with the Hub's current curve | exact / within 0.7% |
| Average position | 33.51 (start 37.94) | 33.509 (37.940) | exact |
| Top 3 / 10 / 20 / 100 | 20 / 43 / 65 / 89 | 20 / 43 / 65 / 89 | exact |
| New / lost: top 3, 10, 20, 100 | 6/5, 10/8, 10/13, 8/3 | 6/5, 10/8, 10/13, 8/3 | exact |
| Improved vs declined | 32 vs 34 | 32 vs 34 | exact |
| Estimated traffic | 1.67 | 1.669 | exact, but only with Semrush's traffic rule (gap 3 below) |
| Cannibalization health | 59% (35 of 86) | 1 − 35/86 = 59.3% (Hub formula) | exact |
| Tag "repair install replacement" | 26.099%, avg pos 3 | position 3 click share is 0.261 | exact |

**Semrush's click-share curve as observed** (visibility of one keyword ÷ the visibility #1 gives it):
1: 1, 2: .3434, 3: .261, 4: .217, 5: .1676, 6: .1126, 7: .1044, 8: .0962, 9: .0824, 10: .0604, 11: .0549, 12: .0412,
13: .0385, 14: .0357, 15: .0343, 16: .033, 17: .0319, 18: .031, 19: .0302, 20: .0288, then roughly linear down to .0085
at 70 (21: .0275, 25: .0253, 29: .0231, 33: .0209, 41: .0165, 50: .014, 58: .0118, 70: .0085).
The Hub's top 10 matches this to two decimals. Positions 12–100 run high in the Hub (at 50 it gives .022 where Semrush
gives .014).

**Semrush's estimated traffic rule:** traffic = local monthly volume × click share × 0.01213, with the constant the same
across every row to within 0.05%. 0.01213 × 30 = 0.364, so the figure is daily visits with 36.4% of searchers clicking
the #1 result. The Hub reports monthly visits with 100% clicking #1, so its figures come out about 82× larger.

## 3. Gaps, by impact on matching Semrush

### Changes the numbers

Status, 2026-12-03: gaps 1, 3, 5 and 6 are fixed in `parseOrganic` and `src/lib/seo/tracking.ts`, and a test in
`tracking.test.ts` reproduces Semrush's Dec 3 Landscape from its 116 positions (visibility 16.29%, average position
33.51, top 3/10/20/100 of 20/43/65/89, traffic 1.67 a day). Traffic stays monthly in the Hub, so it reads 30× Semrush's
daily figure. Gaps 2, 4, 7 and 8 are still open.

1. **(Fixed)** **A map-pack listing counts as a ranking.** Semrush ties the business name ("Always Ready Repair") to the tracked
   domain and counts the local pack as a position (`serp_features: ["geo"]`, e.g. "ac maintenance company riverdale"
   is #1 through the pack). The Hub's `position` is organic results only, and the map pack is a separate flag
   (`inLocalPack`). Semrush's public API without `business_name` gives 16.15% instead of 16.29%. On a local
   campaign, missing this is the biggest source of error. **An AI Overview citation counts too:** on Dec 3, 17 of
   ARR's 89 rankings came from the map pack (`geo`), 5 from an AI Overview (`aio`, e.g. "hvac orland park" #4) and 1
   from site links (`stl`); the other 66 were ordinary organic results.
2. **What is tracked.** Semrush tracks 116 keywords (many with a city in them: "ac repair palos heights"), 15 tags and
   15 hand-picked competitors, from one location: ZIP 60462, desktop. The Hub tracks 12 keywords × 7 city centres
   × 2 devices. Different keywords, location and device mean different numbers, whatever the formulas.
3. **(Fixed)** **The traffic rule** (section 2): change the Hub to the daily, 36.4%-at-#1 rule, or keep monthly and multiply by
   0.364, and label it.
4. **Search volume level.** Semrush uses *local* (ZIP or city) volume, often 0 or 20. The Hub uses Chicago-market
   volume. Traffic only matches with the same volume source.
5. **(Fixed)** **Click-share curve past position 10:** use the observed table above.
6. **(Fixed)** **Landing pages count every ARR URL**, 64 of them. The Hub's `pageStats` only counts the best URL per search (23
   here), so keyword counts and average positions differ: the top page shows 17 / 2.06 on Semrush against 16 / 1.5
   from best URLs only. Using `ourUrls(r)` (all ARR URLs in the results) fixes it.
7. **Competitor visibility depth:** the Hub caps `domainStats` at the top 20; Semrush counts the top 100.
8. **Refresh cadence:** Semrush updates daily; the Hub refreshes weekly. `keepDates` already handles daily runs; the
   refresh needs a schedule.

### Missing from the Hub (smaller)

- Tablet device (Semrush shows desktop / mobile / tablet).
- Two deltas per headline: Semrush shows change over the period and change on the last day.
- Share of Voice (volume-weighted visibility). Semrush offers it as a toggle; the Hub has none.
- "See potential" forecasts (Semrush's 90- and 180-day predictions). The Hub only has `potential` per search.
- A "Cannibal pages 59 / 60" ratio. The Hub lists the pages but doesn't show the ratio.
- Competitor top-3 moves in the summary ("superbheatingandair.com has 4 new keywords in the top 3").
- An AI target in the same summary: Semrush tracks "United States (Gemini)" as a target. The Hub has AI answers on
  their own tab.
- Looker Studio export and share links. The Hub has CSV export and print/PDF.

### Not yet explained

- Semrush's Positive/Negative Impact widget gives "furnace maintenance riverdale" +2.31%, but its summary gives
  +0.64%, which is what the per-keyword rows produce. The widget likely adds up daily changes; unconfirmed.
- How a local-pack listing is numbered (always 1–3, or the pack's place on the page).
- **Whether DataForSEO and Semrush see the same results pages.** Every formula is now confirmed on Semrush's own
  positions, but the Hub gets its positions from DataForSEO. Testing that agreement needs one paid DataForSEO run
  (116 keywords, 60462, desktop, local pack included, about $1 at depth 100), compared with Semrush's rows for the
  same day.

## 4. Can the Hub match Semrush to within 10%?

- **Math (given the same positions and volumes): yes, proven.** Every headline matches exactly on 116 rows once
  gaps 3, 5 and 6 are fixed; visibility is already within 0.7% today.
- **End to end (DataForSEO data): not yet proven.** The pieces are known (gaps 1, 2, 4), and the one remaining
  check is the paid DataForSEO run. `scripts/semrush-parity.ts` does it: it searches Semrush's 116 keywords from ZIP
  60462 on desktop at depth 100 with the AI Overview loaded (about $2.55 at list prices). It compares against
  `.seo/semrush-baseline-2026-12-03.tsv` (git-ignored) and saves the raw results so they can be re-analysed for free
  with `--reuse`. Semrush updates daily, so export a fresh baseline for the day of the run.
