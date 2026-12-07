# Changelog

## 1.0.0 (unreleased)
- Site audit follows internal links: orphan and one-link pages, pages missing from the sitemap, broken and
  redirecting internal links, dead external links, links without anchor text; "Links in" on every audited page.
- Supabase sign-in on every page, API route and server island; the dev stub can't exist in a build.
- Mock sections are refused and left out of the menu in builds.
- Security headers, health check, staging and production environments, guarded deploy script.
- Snapshot push and pull for deployed KV; scheduled refresh workflows (off by default); `seo:refresh --max-usd`.
- Search Console tab, map-pack grid, direct ChatGPT and Claude answers.
