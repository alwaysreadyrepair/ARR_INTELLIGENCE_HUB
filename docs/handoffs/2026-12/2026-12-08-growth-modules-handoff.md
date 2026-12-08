# ARR Hub developer handoff: growth and control modules

Prepared Dec 8, 2026 for Hernan by Jason's office (revised the same day). Repository: `alwaysreadyrepair/ARR_INTELLIGENCE_HUB`, main at `df95225` (PR #16 merged). Everything below is requested; nothing here is agreed until you confirm scope and timing.

## Why we are building this

The Hub is replacing paid subscriptions. The next step is to turn the data the Hub already holds (leads, Sera jobs, property records, weather, SEO) into decisions about money: where marketing dollars produce booked jobs, which customers are likely to need a new system, and which subscriptions renew without anyone noticing.

Tools the Hub reads from but does not replace: QuickBooks, Sera, Broccoli.Ai, Podium, Klaviyo, and the AI services (Claude, OpenAI, Perplexity, HeyGen, ElevenLabs).

## Build order

Modules are ordered by what can start now. Modules marked **blocked** wait on a decision or credential from Jason (see "Decisions needed").

| Order | Module | Size | Can start? | Depends on |
|---|---|---|---|---|
| 0 | Carry-forward items (section 1) | Mixed | Yes | Nothing new |
| 0b | Internal alert email (section 2) | S | Yes | AWS SES or another provider; hosting decision (PR #13) |
| 1 | Subscription and renewal watch | S to M | After QuickBooks approval | QuickBooks read access, alert email |
| 2 | Weather-to-demand alerts | S | Yes | Existing NWS forecast and NOAA normals, alert email |
| 3 | Reviews and listings health | M | After GBP access | GBP access, SerpApi |
| 4 | Membership retention | S to M | Partly | Sera memberships (mirrored); contact fields for the call list |
| 5 | Cost per booked job by channel | L | **Blocked** | Sera contact data, ad spend feeds, Sera history import |
| 6 | Replacement-opportunity list | M | **Blocked** | Sera contact and equipment data, property and permit data |
| 7 | Competitor watch | M | Yes | SEO competitor data, Meta Ad Library |

Sizes: S is about a week of focused work, M two to three weeks, L four or more. Please replace these with your own hour estimates before we lock the order.

## Rules for every module

- **Sera stays the system of record.** The Hub reads, mirrors and counts; it never writes back to Sera.
- **No unattended sends to customers.** Any list that could reach a customer (Klaviyo segment, Podium text, call list) is created as a draft for a person to approve. This matches the Dec 2 handoff rule for permit plays. Internal alerts to Jason's office (modules 1 and 2) may send automatically.
- **Show the inputs behind every number.** No opaque scores; each ranked row says why it is there, in the same style as PR #16 ("counted from").
- **Follow existing patterns:** a repository with mock and Supabase versions, `src/lib/access.ts` readiness gating, `src/data/sections.ts` entries (keep `soon` until a module passes QA), freshness labels, CSV export, print styles, `node --test` coverage.
- **Contact fields follow `forRole`** in `src/lib/crm/clients.ts`: viewers and analysts never see names, phones or emails.
- **Every paid API call goes through a spend cap** like the existing `--max-usd`, and its cost is recorded for module 1.
- **Secrets live in AWS Secrets Manager** like the existing `arr-hub/reporting/production/*` keys. Never in the repo or chat. Tokens that rotate (QuickBooks, Google) are written back to Secrets Manager by the job, so the job's role needs `secretsmanager:PutSecretValue` on its own secret only.
- **Definition of done:** tests pass, the live page works at phone width, the acceptance checks below pass on live data, and Jason's office signs off with screenshots.

## 1. Carry-forward items (still open)

These come from the Dec 7 replacement specs. Status reflects main at `df95225`.

| ID | Item | Status | Ask |
|---|---|---|---|
| R-1 | PR #16 (Sera client mirror, vault, /clients) | **Merged Dec 8** | Run the vault restore test against S3 and reply with the result |
| R-2 | PR #11 then #12 (Semrush-style counting, direct Gemini and Perplexity) | Open since Dec 3 to 4 | Confirm whether SerpApi (`c15ba8b`) supersedes parts of them; close or rebase |
| R-3 | Weekly SerpApi schedule (Mon 5 AM CT) | Defined in `infra/aws/serpapi-refresh.yaml`; deploy unconfirmed | Reply with the last successful run time |
| R-4 | Keyword set: Semrush tracks 116 city-named keywords; Hub tracks 12 x 7 cities | Waiting on Jason's decision | None until decided |
| R-5 | Run `scripts/semrush-parity.ts` once and publish the result | Not run (script is in PR #11) | About $2.55 per run per PR #11 |
| R-6 | Date range and period comparison on SEO pages | Partial | Any two refresh dates, side by side |
| R-7 | AEO answers on a schedule with a cap | On demand only | Weekly run, capped samples |
| R-8 | AI bot crawl counts | Blocked: site on Webflow, not proxied by Cloudflare | Waiting on Jason's Cloudflare decision |
| R-9 | AEO share of voice vs named competitors per engine | Partial | Count competitor mentions per answer |
| R-10 | Heat maps module (click, scroll, rage clicks, no personal data, under 20 KB script) | Not started | Waiting on Jason: current tool and whether replays are needed |
| R-11 | Monday.com replacement (boards, items, tasks, notifications, import) | Not started | Waiting on Jason: boards in daily use. The `/clients/work` page from PR #16 may be the base |
| R-12 | RLS disabled on `analysis.homebase_weekly`, `analysis.weather_daily`, `analysis.sera_daily_jobs` | Open | Before applying the fix SQL in `docs/superpowers/plans/2026-12-07-clients-crm.md`, list every reader of these tables. Enabling RLS without policies blocks everything except the server key |
| R-13 | PR #13: move Hub hosting from Cloudflare Workers to AWS (SST + Fargate) | Open since Dec 4 | Merge or close. Every scheduled job below depends on where the Hub runs and how jobs are scheduled |
| R-14 | PR #10: read real property data from Supabase | Open since Dec 5 | Merge or close; module 6 needs it |
| R-15 | PR #14: remove four unused helpers | Open since Dec 4 | Merge or close |

## 2. Internal alert email (new prerequisite)

Modules 1 and 2 email Jason's office. The Hub has no email sender today.

- Add one small sender (AWS SES recommended, since the Hub is moving to AWS) behind a single function such as `sendInternalAlert(subject, body)`.
- Recipients come from config, limited to `@arrhvac.com` addresses. The sender refuses any other domain, so it can never reach a customer.
- Every send is logged (time, subject, recipient, result) and shown on `/settings/billing` with the other running costs.
- Quiet hours (9 PM to 7 AM CT) are enforced in this function, not in each module.

**Acceptance:** a test alert reaches Jason's office; a send to a non-ARR address is refused; a send during quiet hours is held until 7 AM.

## 3. Module 1: Subscription and renewal watch

**Route:** `/settings/billing` (already listed as "Usage and cost, coming soon").

### Data in

- QuickBooks Online API, read-only: Purchases, Bills and Expenses in "Software & Apps" and "Advertising & Marketing".
- Vendor register seeded from Jason's ARR-Software-Subscriptions sheet (Sep 2025 to Aug 2026, 27 lines, $107,346.94). Fields: vendor, QuickBooks vendor names (one or more, so a register vendor can map to how QuickBooks spells it), purpose, owner, status (keep, replacing, cancelled, review), billing cycle (monthly or annual), expected amount, Hub replacement module.
- Hub's own provider costs: SerpApi, DataForSEO, AI answer runs, Google APIs, AWS. Use the existing cost records from the SEO and AEO refreshes.

### Flags

- New vendor not in the register.
- Charge differs from the expected amount by more than 10%.
- Annual renewal due within 45 days, based on the last annual charge (Monday.com charged $3,420 in Nov 2025; Yext $499 in Mar 2026).
- Any charge from a vendor marked cancelled.
- Postings with no vendor name ($7,655 in the sheet period).
- Large unknown vendors (Hikru LLC $25,680, Conduit, Contractor Commerce) until Jason labels them.

### Page

- Monthly spend by vendor and category with a 12-month trend.
- Savings tracker: for each vendor marked replacing, its monthly cost, the Hub module, and status (building, in QA, cancel-ready, cancelled with date).
- Hub running cost per month next to the subscriptions it replaced, so savings are net.

### Jobs

Daily 7 AM CT sync. One email summary to Jason on the 1st of each month, and when a renewal enters the 45-day window (through section 2).

### Acceptance checks

1. Sep 2025 to Aug 2026 totals per category reproduce the sheet to the cent. Per vendor, every difference is listed with its reason (name mapping, missing vendor, posting date), and the unexplained remainder is $0.
2. A test charge from an unregistered vendor raises the new-vendor flag within one sync.
3. Monday.com shows its renewal status and date.

## 4. Module 2: Weather-to-demand alerts

**Route:** banner on `/weather` and Overview, plus an alert email (section 2).

### Triggers (config in `src/data/weather/alerts.ts`)

- Cold: forecast low at or below 10°F within the next 3 days, or 7-day forecast heating degree days at or above 130% of normal. Daily normal = the NOAA 1991 to 2020 monthly normal divided by the days in that month (state this on the page).
- First freeze of the season: first forecast low at or below 32°F after Sep 1.
- Heat: forecast high at or above 92°F on 2 or more consecutive days.
- One alert per event; repeat only if the event gets worse. No alerts 9 PM to 7 AM (enforced by section 2).

### Alert content

Event, dates, how far from normal, and a checklist for a person to act on: raise Google Ads and LSA budgets, raise Meta budget, extend phone coverage, on-call schedule, stock common parts (igniters, flame sensors, capacitors). The Hub never changes ad budgets itself.

### Demand view

Extend the existing weather-vs-demand panel (`src/components/panels/WeatherDemand.astro`) instead of building a new chart: mark alert days on it and show appointment counts on alert days vs other days. The Sera mirror has appointments from Nov 20, 2026 only, so label the comparison "early data, n days" until 12 months exist. It stays labelled as correlation (Pearson r), not causation, on two charts sharing a time axis.

### Acceptance checks

1. A dry run of the triggers against a past cold week of NOAA observations (any winter; no appointment data needed) fires one alert, not several.
2. The alert email shows its inputs (forecast low, normal, percent of normal).
3. No alert sends during quiet hours.

## 5. Module 3: Reviews and listings health

**Route:** `/seo/listings` (under SEO & AEO). Replaces Yext.

### Data in

- Canonical record per location in `src/data/seo/business-locations.ts` (named to avoid confusion with the existing `/seo/locations` rank page): Palos Park and Orland Park, each with exact name, address, phone, website, hours and categories. Jason to confirm the canonical Orland Park name and phone.
- Google Business Profile API for both locations (reviews, replies, profile fields).
- SerpApi Google Maps, Yelp and Bing engines for public listing data and competitor ratings, under a spend cap.
- Apple Business Connect and Bing Places checked by hand monthly if no API is available; record the result in the Hub.

### Checks

Name, address, phone, website, hours and category match per directory; duplicate listings; review count and average rating trend; new reviews this week; reviews without a reply after 48 hours; rating gap vs the top 5 local competitors. Podium still sends review requests; the Hub only reads.

### Acceptance checks

1. The known Orland Park name and phone mismatch shows as a flag.
2. Review counts match each Google profile on the same day.

## 6. Module 4: Membership retention

**Route:** `/clients/members` (under Clients). Remove the "memberships" promise from the `/objects` coming-soon entry so the two don't overlap.

### Data in

Sera memberships, appointments and payments from the `crm` views (69 active members at the PR #16 check).

### Lists

- Due for tune-up this month and next (heating tune-up Sep to Nov, cooling Mar to May; confirm Sera's plan terms).
- Expiring in 30 and 60 days.
- Lapsed in the last 90 days.
- Members with no visit this season.

### Output

Counts and the trend (active, renewed, lapsed per month) can ship now. The weekly call list (CSV and print view) and the draft Klaviyo or Podium audience export need member contact fields, which wait on the same Sera contact data as module 5. Nothing sends automatically.

### Acceptance checks

1. Active member count equals Sera's count on the same day.
2. 10 members spot-checked against Sera for due date and status.

## 7. Module 5: Cost per booked job by channel (blocked)

**Route:** `/growth/roi`, shown as "Marketing ROI" in the sidebar's Growth group next to SEO & AEO and Web Analytics.

**Question it answers:** for each marketing channel, what did we spend, how many leads and booked jobs came from it, and how much revenue did those jobs bring in?

### Blockers

1. **Sera contact data.** Sera webhooks carry no names, phones or emails, and `crm-sera-mirror.sql` has no contact columns. This module needs the Sera API key or the CustomerContactReport export, from Jason through the secure credential path.
2. **Sera history.** The mirror starts Nov 20, 2026. Revenue checks need older invoices, appointments and payments imported first (Sep 2025 onward, to line up with module 1).

### Where contact data lives

Sera contact fields are stored in the `crm` schema next to the customer they belong to, behind the same `forRole` rules as `/clients`. They are not copied anywhere else. Matching uses normalized values (phone in E.164, email lowercased and trimmed) in the database; no contact field is written into `growth.*` tables, logs or exports. Note: hashing a phone number does not hide it (there are only about 10 billion possible numbers), so do not describe hashes as anonymized.

### Data in

| Source | What | How |
|---|---|---|
| Hub Leads | Lead ID, created time, source, GA4 status | Existing LeadStore |
| GA4 and Rybbit | Landing page, channel, booking and contact sessions | Existing Rybbit attribution and GA4 lead events |
| Broccoli.Ai | Inbound calls: time, caller number, tracking number dialed, outcome | Broccoli export or API (confirm what it offers). Tracking number maps to a channel |
| Sera | Customers, contacts, appointments, quotes, invoices, payments | `crm` views (after the blockers above) |
| Meta Ads | Daily spend by campaign | Marketing API, account 1909593268862 (read-only token) |
| Google Ads and LSA | Daily spend by campaign | Google Ads API (needs a developer token) |
| Offline spend | Billboard, mailers, sponsorships | Monthly manual entry form for admins |
| QuickBooks | Monthly marketing totals | Reconciliation only (shares module 1's connection) |

### Matching a lead to a Sera customer

1. A match counts when a Sera customer with the same phone or email has an appointment **created after the lead and within 60 days**, and that appointment is not a membership or recurring maintenance visit.
2. If there is no phone or email match, use Sera's own lead source field when present.
3. If there is still no match, the job goes to "Unattributed". Show this share on the page; do not hide it.

### Channel list (fixed, editable in `src/data/growth/channels.ts`)

Google Ads, Local Services Ads, Google Business Profile and Maps, Organic search, AI assistants (referrals from ChatGPT, Perplexity, Gemini and others), Meta, Email (Klaviyo), Text (Podium), Billboard, Direct mail, Referral, Repeat customer, Unattributed.

**Repeat customer:** the Sera customer had a sold job before the lead's date and the lead has no paid or tracked source.

### Definitions

- **Lead:** a Hub lead, website form, or answered inbound call longer than 30 seconds, deduplicated by phone within 7 days.
- **Touch:** each deduplicated lead from the same person within the 60-day window before the booked appointment. First touch is the earliest, last touch the latest.
- **Booked job:** a Sera appointment matched to the lead as above.
- **Sold job:** an invoice above $0 tied to the booked job.
- **Revenue:** payments received on those invoices (also show invoiced amount).
- Cost per lead = spend / leads. Cost per booked job = spend / booked jobs. Close rate = sold / booked. Return on ad spend = paid revenue / spend. Each figure shows its numerator and denominator.
- Attribution: first touch by default, with a last-touch toggle. Window 60 days, shown on the page.
- Split service calls from replacement jobs (invoice over $4,000 or a replacement line item); averages differ a lot.

### Page

- Headline row: spend, leads, booked jobs, cost per booked job, return on ad spend for the selected range, each with change against the prior period.
- Channel table with the definitions above, sortable, CSV.
- Weekly trend chart per channel.
- Drill-down: click a channel to see its leads with match status (matched, by which method, or unattributed). Contact fields follow `forRole`.
- Data health panel: last sync per source, the unattributed share, and the earliest date with Sera history.

### Jobs

Daily 6 AM CT: pull ad spend for the prior 3 days (late adjustments), Broccoli calls, re-run matching. Store daily facts in `growth.channel_day` (date, channel, spend, leads, booked, sold, invoiced, paid) and `growth.lead_match` (lead ID, Sera customer ID, method, matched at).

### Acceptance checks

Run on the first full month after the Sera history import (December 2026 at the earliest).

1. Meta and Google spend for the month match each Ads Manager within 1%.
2. Invoiced revenue across all channels plus unattributed equals Sera's invoiced total for the month within 1%.
3. 20 random leads checked by hand against Sera: at least 18 match correctly, and none matches only on a membership or recurring visit.
4. The unattributed share is shown and is under 35% after contact data is loaded.
5. The analyst role sees no names, phones or emails, and no contact field appears in `growth.*` tables or the CSV.

## 8. Module 6: Replacement-opportunity list (blocked)

**Route:** `/opportunities`. Blocked on Sera contact data (module 5, blocker 1) and on PR #10 for live property records.

### Data in

- Sera customers with address, appointments and invoices.
- Hub property records: year built, square feet, heating type, central air, last HVAC permit (Cook assessor permits, Naperville and Lombard in DuPage, Will County counts).
- Equipment install year from Sera if it is recorded; otherwise from permits. Jason to confirm whether Sera records install year.

### Tiers (rules, with reasons shown per row)

- **Tier A:** system 15 or more years old (equipment or last permit), and a repair visit in the last 12 months.
- **Tier B:** system 15 or more years old with no recent repair, or home built before 2000 with no HVAC permit on record.
- **Tier C:** system 12 to 14 years old.
- **Exclude:** replacement in the last 10 years, an accepted quote in the last 12 months, an open quote under 30 days old, a do-not-contact flag.

### Output

A ranked list with tier, reasons, last visit, open quotes, and an estimated replacement range from the pricing app if available. Export to a draft Klaviyo segment or a sales follow-up list for approval. Contacting non-customers is out of scope (contact enrichment was excluded in the Dec 2 handoff).

### Acceptance checks

1. Every row lists the facts that put it in its tier.
2. 25 rows spot-checked: none had a recent replacement.
3. The address match rate to property records is shown; target above 85%.

## 9. Module 7: Competitor watch

**Route:** `/seo/competitors` (extend the existing page) with a monthly snapshot.

- Competitor list from the SEO competitor leaderboard plus Jason's named rivals for Palos Park and Orland Park.
- Per competitor: local rank overlap, AI answer mentions, rating and review count, active Meta ads (Ad Library API: count, start dates, creative text), website changes (offers and pricing pages, checked monthly).
- Monthly "what changed" summary in the style of the SEO landscape page.

**Acceptance:** the monthly snapshot is saved and two months can be compared side by side.

## Decisions needed from Jason

1. Sera API key or CustomerContactReport export, entered through the secure credential path (blocks modules 5 and 6, and the module 4 call list).
2. Sera history import back to Sep 2025: what export Sera can give (blocks module 5's revenue checks).
3. Whether Sera records equipment install year (module 6).
4. QuickBooks read-only API app approval (module 1).
5. Google Ads developer token, and whether LSA spend is in the same account (module 5).
6. Broccoli.Ai: tracking numbers per channel and whether call logs can be exported (module 5).
7. Canonical Orland Park name and phone (module 3).
8. Alert recipients at `@arrhvac.com` (section 2).
9. Hosting: merge or close PR #13 (R-13).
10. Keyword set (R-4), Cloudflare proxy (R-8), heat map tool (R-10), Monday.com boards (R-11).

## Screenshots

None attached yet. Live QA screenshots will be added to each module's sign-off once it is on the live Hub.

## Changes from the first Dec 8 draft

- R-1 marked merged; main is now `df95225`. Added open PRs #13, #10 and #14 (R-13 to R-15). R-12 now warns that the RLS fix blocks other readers.
- Added section 2 (internal alert email). The Hub had no way to send email, and modules 1 and 2 need one.
- Reordered by what can start now. Cost per booked job and the replacement list are marked blocked on Sera contact data; modules renumbered to match.
- Module 5: the revenue check moved off November, because Sera history in the Hub starts Nov 20, 2026; a history import is now a listed blocker. Contact data stays in `crm` behind `forRole` instead of the contradictory "no raw contact data" rule, and hashing is no longer described as protection. Matching excludes membership and recurring visits and requires the appointment to come after the lead; "Repeat customer" and "touch" are defined.
- Module 1: vendor-name mapping added; the to-the-cent check is per category, with per-vendor differences explained.
- Module 2: extends the existing weather-vs-demand panel; daily normals defined; the dry run no longer needs appointment data.
- Module 3: canonical locations file renamed to avoid clashing with the `/seo/locations` page.
- Module 4: overlap with the `/objects` coming-soon entry removed; the call list waits on contact data.
