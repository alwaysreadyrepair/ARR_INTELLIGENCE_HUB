# Known limitations (1.0)

- Live property, market, coverage and snapshot history use the existing Supabase project. Cook County property details show dated permits reported to the county assessor. Municipal reporting varies. DuPage permit history covers the City of Naperville pilot in ZIPs 60540, 60563, 60564 and 60565 and the Village of Lombard archive in ZIP 60148. The Lombard file ends in 2021. Additional DuPage issuers, Will County permit history, and permit filters on Properties and Markets are pending. NOAA station history can lag the current forecast by several days. Demand, quality and project data remain unavailable.
- SEO positions are samples; keyword demand is Search Console impressions, which only count searches where ARR appeared, so it understates keywords ARR barely ranks for; AI answers vary between runs.
- If the site is DNS-only in Cloudflare, crawler and edge totals show n/a. Privacy tools make AI-referral visits a floor.
- Cognito manages invited staff accounts, password recovery and production MFA.
- A removed user keeps access until their access token expires. Cognito access tokens expire after 15 minutes.
- The existing property snapshot refresh is restricted to Cognito admins. The county import wizard and other write controls are read-only.
- The content security policy allows inline scripts and styles (Astro server islands, chart styles).
- Fonts load from Google.
- The PR 3 prices for direct AI answers are assumptions, so their recorded cost is approximate.
- Search Console, OpenAI, Anthropic, and the AWS reporting schedules require live staging verification.
