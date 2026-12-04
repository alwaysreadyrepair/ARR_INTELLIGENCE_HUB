# Where ARR's SEO & AEO data comes from

A decision record, 2026-12-03. It compares Semrush, Google's own APIs, the AI companies' own APIs, DataForSEO and
OpenSEO as sources for the Hub's SEO & AEO tab, and records what was decided.

**Decision: option B.** Use Google's and the AI companies' own APIs for everything they can supply, and keep
DataForSEO only for what nobody else sells: organic rankings, Google AI Overview, AI Mode and the map pack.

**Prices** are list prices or the code's own estimates on this date. Check each provider's pricing page before
relying on them; they change.

---

## 1. The short version

- **Google does not sell search rankings.** No Google API, paid or free, tells you "ARR is #4 for *furnace repair* in
  Orland Park" or what an AI Overview says. Anyone who shows rankings (Semrush, DataForSEO, OpenSEO) runs the
  searches themselves and charges for it. Scraping Google yourself breaks Google's terms, so it isn't an option.
- **Google does give, mostly free:** your real clicks and impressions (Search Console), your Google Business Profile
  numbers, keyword search volumes (Keyword Planner) and Gemini's answers (paid per search).
- **The AI companies sell their answers directly:** OpenAI, Anthropic, Google (Gemini) and Perplexity all have APIs
  with web search. The Hub can now ask all four directly.
- **OpenSEO is not a data source.** It's an open-source app that runs on DataForSEO. The Hub's SEO tab was partly
  modelled on it.
- **Cost:** roughly **$15–25 a month** for the Hub as configured, against about $140–250 a month for Semrush.

---

## 2. What each piece is

**An API** is a way for one program to ask another for data. The Hub's refresh script (`npm run seo:refresh`)
calls APIs, saves what comes back as a snapshot, and the Hub's pages read that snapshot. Browsing the Hub never
calls a paid API; only a refresh does.

**Semrush** is a full SEO product with a monthly subscription. Its Position Tracking is the Landscape report the
Hub now reproduces (`docs/SEO-SEMRUSH-GAP.md`). Easy and complete, but expensive and generic.

**Google's APIs** give Google's own data about **your** site and **your** business: accurate, but only about you.
No competitors' rankings, no results page.

**The AI companies' APIs** (OpenAI, Anthropic, Gemini, Perplexity) answer a question the way their apps do, with
web search. An API answer is close to, but not always the same as, what the consumer app shows a signed-in user.

**DataForSEO** is a wholesale data provider. It runs Google searches (organic, Maps, AI Overview, AI Mode) and
asks the AI assistants, and returns the raw results, pay-as-you-go from prepaid credit.

**OpenSEO** ([github.com/every-app/open-seo](https://github.com/every-app/open-seo)) is an open-source (MIT)
"alternative to Semrush and Ahrefs" that needs your own DataForSEO key, hosted (a subscription plus a markup on
DataForSEO calls) or self-hosted. It has no ARR-specific views (map-pack grid, city × keyword matrix, Search
Console next to rankings, the Hub's honesty rules).

---

## 3. Feature by feature

✓ = yes · ~ = partly or an approximation · ✗ = no

| What you want to know | Semrush | Google APIs | AI companies' APIs | DataForSEO | OpenSEO |
|---|---|---|---|---|---|
| ARR's organic position per keyword and city | ✓ daily | ✗ (Search Console gives an average only) | ✗ | ✓ | ✓ (via DataForSEO) |
| Map-pack position, grid over the service area | ✓ | ~ Places API approximates it | ✗ | ✓ | ~ |
| Google AI Overview / AI Mode | ✓ / ~ | ✗ | ✗ | ✓ | ✓ / ~ |
| ChatGPT, Claude, Gemini, Perplexity answers | ✓ (AI toolkit, extra cost) | Gemini only | ✓ | ✓ | ✓ |
| Competitor visibility on the same searches | ✓ | ✗ | names in answers only | ✓ | ✓ |
| Keyword search volume | ✓ | ✓ Keyword Planner | ✗ | ✓ | ✓ |
| Real clicks and impressions (not estimates) | ✗ | ✓ Search Console | ✗ | ✗ | ✗ |
| Your Business Profile (calls, directions, views) | ✗ | ✓ Business Profile API | ✗ | ✗ | ✗ |
| Backlinks | ✓ | ✗ | ✗ | ✓ | ✓ |
| Site audit | ✓ | ✗ | ✗ | (the Hub crawls the site itself, free) | ✓ |
| Built around ARR's cities, services and brand rules | ✗ | n/a | n/a | ✓ (the Hub) | ✗ |

Search Console's position is an average across every location and device, about 2–3 days behind, and only for
searches ARR already appeared in. It is not a substitute for the ZIP- or city-level rank check.

---

## 4. The Google APIs in detail

| API | What it gives | Cost | Setup | Used by the Hub? |
|---|---|---|---|---|
| **Search Console API** | Real clicks, impressions, CTR and average position; 16 months of history | Free | Service account added to the property (~10 min) | **Yes**, Search Console tab. Needs `GSC_SERVICE_ACCOUNT`. |
| **Gemini API with Google Search grounding** | Gemini's answer to a homeowner's question, and which sites it rests on | $14 per 1,000 searches after 5,000 free a month, plus tokens | API key | **Yes**, with `GEMINI_API_KEY`. No location option: the town comes from the prompt. |
| **Business Profile Performance API** | Searches vs Maps views, calls, website clicks, direction requests, by day | Free | Google must approve API access for the Business Profile account; then OAuth | **Not yet.** Apply for access first; a tab can follow. |
| **Google Ads API (Keyword Planner)** | Monthly search volume by keyword and location | Free with a Google Ads account; exact numbers need active ad spend | Developer token approved for at least Basic access (takes days) + OAuth | **Not yet.** Only worth it if ARR runs Google Ads; DataForSEO's volumes cost about $0.17 a refresh. |
| **Places API (New)** | Businesses near a point, ratings, review counts | Per call after a free monthly allowance | API key | **No.** It only approximates the 3-pack, and Google Maps Platform terms limit storing place data (about 30 days except place IDs), which conflicts with keeping 26 weeks of grid history. |
| **Programmable Search (Custom Search) API** | A web search that is not the real results page | 100 a day free | API key | **No.** Closed to new customers, and its results don't match real Google. |
| *Organic rankings, AI Overview, AI Mode* | *No such API exists.* | — | — | DataForSEO. |

---

## 5. Option B: what runs where

| Hub area | Source | Approx. per weekly refresh |
|---|---|---|
| Search Console | Search Console API | free |
| AI answers: ChatGPT, Claude, Gemini, Perplexity | Each maker's own API when its key is set (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `PERPLEXITY_API_KEY`); DataForSEO otherwise | ~$1.10–1.80 direct, ~$0.65 via DataForSEO |
| AI answers: Google AI Overview, AI Mode | DataForSEO (no other source) | ~$0.06 |
| Visibility, Rankings, Pages, Tags, Competitors | DataForSEO organic, **top 20** (was top 50) | ~$0.67 |
| Map pack + grid | DataForSEO Maps | ~$0.54 |
| Keyword volumes, intent, difficulty | DataForSEO (Keyword Planner if ARR runs Ads) | ~$0.17 |
| Competitor profiles (domain rank, backlinks) | DataForSEO | ~$0.27 |
| Site audit | The Hub's own crawler | free |

`npm run seo:refresh -- --dry-run` prints the exact plan: **~$2.36 a refresh** with no AI keys set, about **$3.40**
with all four. Weekly, that's roughly **$10–15 a month**; adding a daily rankings check (`npm run seo:daily`, ~$0.67)
brings it to roughly **$30 a month**.

**Going direct costs a little more, not less.** DataForSEO resells each AI answer for about $0.02. Direct answers
are priced from tokens and searches: about $0.01 for Perplexity Sonar, $0.05–0.06 for ChatGPT and Gemini, and
about $0.10 for Claude Opus 5.5 (a cheaper Claude model via `ANTHROPIC_MODEL` brings that down). What direct buys is
control: the search runs from Orland Park (except Gemini), the model is the one ARR picks, and the answer comes from
the company that makes the assistant.

**Depth 20 trade-off.** Rank checks cost 40% of what they did. ARR at positions 21–50 now shows as "not ranked"
and counts as 100 in average position (Semrush's rule for a miss), so average position reads worse than Semrush's
when ARR sits at 21–100. Almost no clicks come from past position 20. Raise `RANK_DEPTH` in
`src/data/seo/targets.ts` if that matters more than the cost.

### Why not Semrush

It costs 5–10× as much. The Hub reproduces its Landscape from the same kind of positions and adds what Semrush
doesn't have: real Search Console data next to rankings, the map-pack grid, direct AI answers and ARR's own cities
and brand rules. Semrush still makes sense if nobody will maintain the refresh, or for market-wide research on
keywords ARR doesn't track yet.

### Why not drop DataForSEO entirely (option A)

It would save about $5–10 a month and lose organic rankings, AI Overview, AI Mode and the true map pack: the core of
what Semrush gives today. Nothing else can supply them.

### Why not OpenSEO

Good tool, same data (DataForSEO), but a second app to log into with no ARR-specific views. The Hub already ported
its matching code (`THIRD_PARTY_NOTICES.md`). Worth borrowing ideas from, not switching to.

---

## 6. What's done and what's left

Done (this change):
- Gemini through the Gemini API with Google Search grounding, and Perplexity through its Agent API (its Sonar chat
  endpoint was retired on 2026-09-27), alongside the existing direct ChatGPT and Claude.
- Rank checks at top 20.

To switch off Semrush:
1. **DataForSEO:** add credit and put the API login/password in `.env`. Optionally run `scripts/semrush-parity.ts`
   (~$2.55) once to confirm its rankings match Semrush's.
2. **AI keys:** set whichever of `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `PERPLEXITY_API_KEY` you
   want asked directly (in `.env`, and as GitHub secrets for the scheduled refresh).
3. **Search Console:** service account key in `.env` (`GSC_SERVICE_ACCOUNT`). Then `scripts/semrush-gsc.ts` compares
   Semrush with Google's real positions for free.
4. **Move Semrush's 116 keywords and tags** into `src/data/seo/targets.ts`, and add the ZIP 60462 location.
5. **Schedule the refresh** (rankings daily, everything else weekly). Today the scheduled workflow pushes the
   snapshot to Cloudflare KV; with the Hub moving to AWS, where the snapshot lives and what runs the schedule are
   still to be decided.
6. **Business Profile:** apply for Business Profile API access now (approval takes time); build the tab once approved.
7. **Run both side by side for 2–4 weeks**, then cancel Semrush.

---

## 7. Glossary

- **SEO:** showing up in Google's regular results.
- **AEO (answer engine optimisation):** showing up in AI answers (ChatGPT, Gemini, Perplexity, Claude, Google's AI
  Overview and AI Mode).
- **Map pack / local 3-pack:** the map with three businesses at the top of local searches.
- **Visibility:** the share of possible clicks ARR gets across the tracked searches (#1 everywhere = 100%).
- **Depth:** how many results deep a rank check looks. Top 20 costs two-fifths of top 50.
- **Grounding:** an AI model searching the web and basing its answer on what it found.
- **Service account:** a robot Google login that a script uses to read your data, without your password.
