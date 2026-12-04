# Changelog

## 1.0.0 (unreleased)
- Supabase sign-in on every page, API route and server island; the dev stub can't exist in a build.
- Mock sections are refused and left out of the menu in builds.
- Security headers, health check, staging and production environments, guarded deploy script.
- Snapshot push and pull for deployed KV; scheduled refresh workflows (off by default); `seo:refresh --max-usd`.
- Search Console tab, map-pack grid, direct ChatGPT and Claude answers.
- SEO tracking now counts like Semrush Position Tracking (docs/SEO-SEMRUSH-GAP.md): Semrush's click-share curve and
  traffic rule (36.4% of searchers click #1, so estimated traffic drops to about a third), a map-pack listing or AI
  Overview citation counts as ARR's position (organic-only kept as `organic`), and Pages counts every ranking ARR URL.
  Refreshes before this have organic-only positions, so the first refresh after it shows a step up.
- SEO data sources, option B (docs/SEO-DATA-SOURCES-DECISION.md): Gemini (Gemini API with Google Search grounding)
  and Perplexity (Agent API) can be asked directly with `GEMINI_API_KEY` / `PERPLEXITY_API_KEY`, like ChatGPT and
  Claude. Rank checks go 20 results deep instead of 50, so a refresh's rankings cost about 40% as much; ARR at 21–50
  now shows as not ranked.
