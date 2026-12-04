# Changelog

## 1.0.0 (unreleased)
- Moved hosting from Cloudflare Workers to AWS: SST deploys a Fargate container behind a load balancer, snapshots move from KV to S3 (conditional writes, 90-day backups), and `.github/workflows/deploy.yml` deploys with GitHub OIDC. `wrangler.json` is replaced by `deploy.json`; `.dev.vars` folds into `.env`; `seo:load` and `traffic:load` are gone (dev reads the snapshot files directly).
- Supabase sign-in on every page, API route and server island; the dev stub can't exist in a build.
- Mock sections are refused and left out of the menu in builds.
- Security headers, health check, staging and production environments, guarded deploy script.
- Snapshot push and pull for deployed KV; scheduled refresh workflows (off by default); `seo:refresh --max-usd`.
- Search Console tab, map-pack grid, direct ChatGPT and Claude answers.
