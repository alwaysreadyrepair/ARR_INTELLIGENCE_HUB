# ARR Hub developer handoff: growth and control modules

Prepared Dec 8, 2026 for Hernan by Jason's office. Spend figures are kept out of this public repository. Repository: https://github.com/alwaysreadyrepair/ARR_INTELLIGENCE_HUB (main at 3565c74). Everything below is requested; nothing here is agreed until you confirm scope and timing.

## Why we are building this

The Hub is replacing paid subscriptions. The next step is to turn the data the Hub already holds (leads, Sera jobs, property records, weather, SEO) into decisions about money: where marketing dollars produce booked jobs, which customers are likely to need a new system, and which subscriptions renew without anyone noticing.

Kept tools that the Hub reads from but does not replace: QuickBooks, Sera, Broccoli.Ai, Podium, Klaviyo, and the AI services (Claude, OpenAI, Perplexity, HeyGen, ElevenLabs).

## Build order

| Order | Module | Size | Depends on |
| --- | --- | --- | --- |
| 0 | Carry-forward items (section 1) | Mixed | Nothing new |
| 1 | Cost per booked job by channel | L | PR #16 merged, Sera contact data, ad spend feeds |
| 2 | Subscription and renewal watch | S | QuickBooks read access |
| 3 | Weather-to-demand alerts | S | Existing weather data, PR #16 for backtest |
| 4 | Membership retention | S to M | PR #16 memberships, Sera contact data |
| 5 | Replacement-opportunity list | M | PR #16, property and permit data |
| 6 | Reviews and listings health | M | GBP access, SerpApi |
| 7 | Competitor watch | M | SEO competitor data, Meta Ad Library |

Sizes: S is about a week of focused work, M two to three weeks, L four or more. Please replace these with your own hour estimates before we lock the order.

## Rules for every module

- Sera stays the system of record. The Hub reads, mirrors and counts; it never writes back to Sera.
- No unattended sends. Any list that could reach a customer (Klaviyo segment, Podium text, call list) is created as a draft for a person to approve. This matches the Dec 2 handoff rule for permit plays.
- Show the inputs behind every number. No opaque scores; each ranked row says why it is there, in the same style as PR #16 ("counted from").
- Follow existing patterns: a repository with mock and Supabase versions, `src/lib/access.ts` readiness gating, `sections.ts` entries (keep "coming soon" until a module passes QA), freshness labels, CSV export, print styles, `node --test` coverage.
- Contact fields follow `forRole` in `src/lib/crm/clients.ts`: viewers and analysts never see names, phones or emails.
- Every paid API call goes through a spend cap like `--max-usd`, and its cost is recorded for module 2.
- Secrets live in AWS Secrets Manager like the existing `arr-hub/reporting/production/*` keys. Never in the repo or chat.
- Definition of done: tests pass, live page works at phone width, acceptance checks below pass on live data, and Jason's office signs off with screenshots.

## 1. Carry-forward items (still open)

These come from the Dec 7 replacement specs. Status reflects main at 3565c74.

| ID | Item | Status | Ask |
| --- | --- | --- | --- |
| R-1 | Merge PR #16 (Sera client mirror, vault, /clients) | Open | Merge after vault restore test runs against S3 |
| R-2 | Merge PR #11 then #12 (Semrush-style counting, direct Gemini and Perplexity) | Open since Dec 3 to 4 | Confirm whether SerpApi (c15ba8b) supersedes parts of them; close or rebase |
| R-3 | Confirm the weekly SerpApi schedule (Mon 5 AM CT) is deployed and enabled | In infra, deploy unconfirmed | Reply with the last successful run time |
| R-4 | Keyword set: Semrush tracks 116 city-named keywords; Hub tracks 12 x 7 cities | Waiting on Jason's decision | None until decided |
| R-5 | Run `scripts/semrush-parity.ts` once and publish the result | Not run | About $2.55 per run per PR #11 |
| R-6 | Date range and period comparison on SEO pages | Partial | Any two refresh dates, side by side |
| R-7 | AEO answers on a schedule with a cap | On demand only | Weekly run, capped samples |
| R-8 | AI bot crawl counts | Blocked: site on Webflow, not proxied by Cloudflare | Waiting on Jason's Cloudflare decision |
| R-9 | AEO share of voice vs named competitors per engine | Partial | Count competitor mentions per answer |
| R-10 | Heat maps module (click, scroll, rage clicks, no personal data, under 20 KB script) | Not started | Waiting on Jason: current tool and whether replays are needed |
| R-11 | Monday.com replacement (boards, items, tasks, notifications, import) | Not started | Waiting on Jason: boards in daily use. PR #16 work page may be the base |
| R-12 | RLS disabled on three `analysis.*` tables (your PR #16 finding) | Open | Apply the fix SQL from the plan doc |

## 2. Module 1: Cost per booked job by channel

Route: `/growth/roi` (new "Growth" item next to SEO & AEO and Web Analytics).

Question it answers: for each marketing channel, what did we spend, how many leads and booked jobs came from it, and how much revenue did those jobs bring in?

### Data in
| Source | What | How |
| --- | --- | --- |
| Hub Leads | Lead ID, created time, source, GA4 status | Existing `LeadStore` |
| GA4 and Rybbit | Landing page, channel, booking and contact sessions | Existing `RybbitSnapshot` attribution and GA4 lead events |
| Broccoli.Ai | Inbound calls: time, caller number, tracking number dialed, outcome | Broccoli export or API (confirm what it offers). Tracking number maps to a channel |
| Sera (PR #16) | Customers, appointments, quotes, invoices, payments | `crm` views |
| Meta Ads | Daily spend by campaign | Marketing API, ARR ad account (read-only token) |
| Google Ads and LSA | Daily spend by campaign | Google Ads API (needs a developer token) |
| Offline spend | Billboard, mailers, sponsorships | Monthly manual entry form for admins |
| QuickBooks | Monthly marketing totals | Reconciliation only (shares module 2's connection) |

### Matching a lead to a Sera customer
1. Normalize phone (E.164) and email (lowercase, trimmed), then compare SHA-256 hashes only. Do not store raw contact data outside the existing lead store.
2. A match counts when a Sera customer with the same phone or email has an appointment created within 60 days after the lead.
3. If there is no phone or email match, use Sera's own lead source field when present.
4. If there is still no match, the job goes to "Unattributed". Show this share on the page; do not hide it.
5. Blocker: Sera webhooks carry no names, phones or emails (PR #16 note). This module needs the Sera API key or the CustomerContactReport export. Jason to provide through the secure credential path.

### Channel list (fixed, editable in `src/data/growth/channels.ts`)
Google Ads, Local Services Ads, Google Business Profile and Maps, Organic search, AI assistants (referrals from ChatGPT, Perplexity, Gemini and others), Meta, Email (Klaviyo), Text (Podium), Billboard, Direct mail, Referral, Repeat customer, Unattributed.

### Definitions
- Lead: a Hub lead, website form, or answered inbound call longer than 30 seconds, deduplicated by phone within 7 days.
- Booked job: a Sera appointment tied to the lead.
- Sold job: an invoice above $0 tied to the booked job.
- Revenue: payments received on those invoices (also show invoiced amount).
- Cost per lead = spend / leads. Cost per booked job = spend / booked jobs. Close rate = sold / booked. Return on ad spend = paid revenue / spend.
- Attribution: first touch by default, with a last-touch toggle. Window 60 days, shown on the page.
- Split service calls from replacement jobs (invoice over $4,000 or a replacement line item); averages differ a lot.

### Page
- Headline row: spend, leads, booked jobs, cost per booked job, return on ad spend for the selected range, each with change against the prior period.
- Channel table with the definitions above, sortable, CSV.
- Weekly trend chart per channel.
- Drill-down: click a channel to see its leads with match status (matched, by which method, or unattributed). Contact fields follow `forRole`.
- Data health panel: last sync per source and the unattributed share.

### Jobs
- Daily 6 AM CT: pull ad spend for the prior 3 days (late adjustments), Broccoli calls, re-run matching.
- Store daily facts in `growth.channel_day` (date, channel, spend, leads, booked, sold, invoiced, paid) and `growth.lead_match` (lead ID, Sera customer ID, method, matched at).

### Acceptance checks
1. Meta and Google spend for November match each Ads Manager within 1%.
2. November invoiced revenue across all channels plus unattributed equals Sera's November invoiced total within 1%.
3. 20 random leads checked by hand against Sera: at least 18 match correctly.
4. Unattributed share is shown and under 35% after contact data is loaded.
5. Analyst role sees no names, phones or emails.

## 3. Module 2: Subscription and renewal watch

Route: `/settings/billing` (already listed as "Usage and cost, coming soon").

### Data in
- QuickBooks Online API, read-only: Purchases, Bills and Expenses in "Software & Apps" and "Advertising & Marketing".
- Vendor register seeded from Jason's subscription sheet (QuickBooks, Sep 2025 to Aug 2026), shared privately, not in this repository. Fields: vendor, purpose, owner, status (keep, replacing, cancelled, review), billing cycle (monthly or annual), expected amount, Hub replacement module.
- Hub's own provider costs: SerpApi, DataForSEO, AI answer runs, Google APIs, AWS. Use the existing cost records from the SEO and AEO refreshes.

### Flags
- New vendor not in the register.
- Charge differs from the expected amount by more than 10%.
- Annual renewal due within 45 days, based on the last annual charge (Monday.com and Yext both bill annually).
- Any charge from a vendor marked cancelled.
- Postings with no vendor name.
- Vendors marked review until Jason labels them.

### Page
- Monthly spend by vendor and category with 12-month trend.
- Savings tracker: for each vendor marked replacing, its monthly cost, the Hub module, and status (building, in QA, cancel-ready, cancelled with date).
- Hub running cost per month next to the subscriptions it replaced, so savings are net.

### Jobs
- Daily 7 AM CT sync; one email summary to Jason on the 1st of each month and when a renewal enters the 45-day window.

### Acceptance checks
1. Sep 2025 to Aug 2026 totals per vendor reproduce Jason's sheet to the cent (checked privately).
2. A test charge from an unregistered vendor raises the new-vendor flag within one sync.
3. Monday.com shows its renewal status and date.

## 4. Module 3: Weather-to-demand alerts

Route: banner on `/weather` and Overview, plus an alert email.

### Triggers (config in `src/data/weather/alerts.ts`)
- Cold: forecast low at or below 10°F within the next 3 days, or 7-day forecast heating degree days at or above 130% of normal.
- First freeze of the season (first forecast low at or below 32°F after Sep 1).
- Heat: forecast high at or above 92°F on 2 or more consecutive days.
- One alert per event; repeat only if the event gets worse. No alerts 9 PM to 7 AM.

### Alert content
Event, dates, how far from normal, and a checklist for a person to act on: raise Google Ads and LSA budgets, raise Meta budget, extend phone coverage, on-call schedule, stock common parts (igniters, flame sensors, capacitors). The Hub never changes ad budgets itself.

### Backtest
Daily Sera appointment counts (from PR #16, history from Nov 20, 2026, more once older data is imported) against heating degree days, so the page shows the lift on alert days vs normal days. Label it as early data until 12 months exist.

### Acceptance checks
1. A dry run against a past cold week fires one alert, not several.
2. The alert email shows inputs (forecast low, normal, percent of normal).
3. No alert sends during quiet hours.

## 5. Module 4: Membership retention

Route: `/clients/members` (under the Clients section from PR #16).

### Data in
Sera memberships, appointments and payments from the `crm` views (69 active members at the PR #16 check).

### Lists
- Due for tune-up this month and next (heating tune-up Sep to Nov, cooling Mar to May; confirm Sera's plan terms).
- Expiring in 30 and 60 days.
- Lapsed in the last 90 days.
- Members with no visit this season.

### Output
A weekly call list for the office (CSV and print view), counts trend (active, renewed, lapsed per month), and a draft Klaviyo or Podium audience export for approval. Nothing sends automatically.

### Acceptance checks
1. Active member count equals Sera's count on the same day.
2. 10 members spot-checked against Sera for due date and status.

## 6. Module 5: Replacement-opportunity list

Route: `/opportunities`.

### Data in
- Sera customers with address, appointments and invoices.
- Hub property records: year built, square feet, heating type, central air, last HVAC permit (Cook assessor permits, Naperville and Lombard in DuPage, Will County counts).
- Equipment install year from Sera if it is recorded; otherwise from permits.

### Tiers (rules, with reasons shown per row)
- Tier A: system 15 or more years old (equipment or last permit), and a repair visit in the last 12 months.
- Tier B: system 15 or more years old with no recent repair, or home built before 2000 with no HVAC permit on record.
- Tier C: system 12 to 14 years old.
- Exclude: replacement in the last 10 years, an accepted quote in the last 12 months, open quote under 30 days old, do-not-contact flag.

### Output
Ranked list with tier, reasons, last visit, open quotes, and estimated replacement range from the pricing app if available. Export to a draft Klaviyo segment or a sales follow-up list for approval. Contacting non-customers is out of scope (contact enrichment was excluded in the Dec 2 handoff).

### Acceptance checks
1. Every row lists the facts that put it in its tier.
2. 25 rows spot-checked: none had a recent replacement.
3. Address match rate to property records shown; target above 85%.

## 7. Module 6: Reviews and listings health

Route: `/seo/listings` (under SEO & AEO). Replaces Yext.

### Data in
- Canonical record per location in `src/data/seo/locations.ts`: Palos Park and Orland Park, each with exact name, address, phone, website, hours and categories. Jason to confirm the canonical Orland Park name and phone.
- Google Business Profile API for both locations (reviews, replies, profile fields).
- SerpApi Google Maps, Yelp and Bing engines for public listing data and competitor ratings.
- Apple Business Connect and Bing Places checked by hand monthly if no API is available; record the result in the Hub.

### Checks
Name, address, phone, website, hours and category match per directory; duplicate listings; review count and average rating trend; new reviews this week; reviews without a reply after 48 hours; rating gap vs top 5 local competitors. Podium still sends review requests; the Hub only reads.

### Acceptance checks
1. The known Orland Park name and phone mismatch shows as a flag.
2. Review counts match each Google profile on the same day.

## 8. Module 7: Competitor watch

Route: `/seo/competitors` (extend the existing page) with a monthly snapshot.

- Competitor list from the SEO competitor leaderboard plus Jason's named rivals for Palos Park and Orland Park.
- Per competitor: local rank overlap, AI answer mentions, rating and review count, active Meta ads (Ad Library API: count, start dates, creative text), website changes (offers and pricing pages, checked monthly).
- Monthly "what changed" summary in the style of the SEO landscape page.
- Acceptance: the monthly snapshot is saved and two months can be compared side by side.

## Decisions needed from Jason

1. Sera API key or CustomerContactReport export, entered through the secure credential path (blocks modules 1, 4 and 5).
2. QuickBooks read-only API app approval (module 2).
3. Google Ads developer token, and whether LSA spend is in the same account (module 1).
4. Broccoli.Ai: tracking numbers per channel and whether call logs can be exported (module 1).
5. Canonical Orland Park name and phone (module 6).
6. Keyword set (R-4), Cloudflare proxy (R-8), heat map tool (R-10), Monday.com boards (R-11).

## Screenshots

None attached yet. Live QA screenshots will be added to each module's sign-off once it is on the live Hub.

