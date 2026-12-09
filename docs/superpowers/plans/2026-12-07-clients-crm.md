# /clients — ARR's CRM layer on top of Sera

**Goal.** Keep a full, restorable copy of ARR's Sera customers and their history in the Hub, and use that copy for analysis that Sera can't do on its own. Sera stays the system of record. Dispatch, invoicing and memberships keep running in Sera. The Hub reads Sera data and adds a layer on top of it.

## Design calls (decided up front)

1. **Sera is the source of truth, and the Hub reads only.** v1 writes nothing back to Sera. Notes, tags and segments that only the Hub keeps are stored in Hub-owned tables. Sera's own records are never edited.
2. **The backup has two layers.** Both are needed.
   - *Mirror:* `crm.*` tables in the Intelligence Hub Supabase project, kept current. Pages read from this mirror.
   - *Vault:* a nightly gzipped JSON dump of the full mirror, written to the existing encrypted, versioned S3 bucket with a retention lifecycle. If Sera or Supabase is lost, the vault is what we restore from.
3. **Data comes in two ways.**
   - *Nightly full pull* from `api.sera.tech`: customers, locations, memberships, jobs/opportunities, appointments, quotes, invoices and payments. It upserts by Sera id. It also catches anything the webhooks missed and records deletions and merges.
   - *Webhooks for freshness:* `public.sera_events` already receives Sera webhooks (1,537 deliveries since 2026-11-20, **0 processed**). A worker reads the record named in each event back from the API, upserts it, and sets `processed_at` or `process_error`. Webhook payloads contain only ids, so the record has to be read back.
4. **Data families stay separate.** This follows CLAUDE.md. A Sera location links to a county property by `property_id`, which a matcher sets using the pricing app's address normalizer. County facts are never copied onto customer rows. Weather links by `weatherAreaId`, as it does today.
5. **No composite scores.** No "customer health" number and no "opportunity score". Every figure is a count or a sum with its inputs and denominator shown. Invoice and revenue amounts are labelled internal-only, as sale prices already are.
6. **Personal data is gated by role.** Viewers see counts and ZIP-level analytics only. Names, phones, emails and street addresses need the operator or admin role. RLS is on for every `crm.*` table and only the server key can read them. Hub API keys never return contact fields.
7. **One page instead of two.** `/clients` takes the place of the `/people` coming-soon entry in `sections.ts`, which already describes this page. Shipping `/clients` also unblocks `/segments`, `/events` and `/objects`, which can then be built on the same tables.

## What ARR gets that Sera doesn't give

- **Customer list joined to the house.** Year built, square footage, heating type and last HVAC permit, taken from the county record for each service address. Example: "members in 1950s homes with no furnace permit since 2010".
- **Customer base compared with the territory.** By ZIP: ARR customers ÷ homes in the county snapshot. These are penetration counts with their denominators, not a score.
- **Retention and cohorts.** Customers by the month of their first job, and how many came back at 6, 12 and 24 months. Membership renewals, expiries and failed payments over time.
- **Revenue analytics.** By department, ZIP and job type. Average ticket, repeat rate, and the share of revenue that comes from members. All amounts labelled internal-only.
- **One timeline per customer.** Every Sera event (booked, trip started, completed, quote proposed or accepted, paid, membership renewed or expired), plus Hub notes, on one feed.
- **Work lists.** Memberships expiring in the next 30 days, failed payments, proposed quotes not accepted after 14 days, and members with no visit in 12 months. Each list links to the record in Sera, where the work gets done.

## Data model (`crm` schema, Supabase)

| Table | Key | Notes |
|---|---|---|
| `crm.customers` | `sera_customer_id` | name, status, tags, created, merged_into |
| `crm.contacts` | id | phone/email per customer; PII |
| `crm.locations` | `sera_location_id` | address, zip, `property_id` (nullable, from the matcher), `weather_area_id` |
| `crm.memberships` | id | plan, status, start/renew/expire dates, location |
| `crm.jobs` | id | opportunity/job, department, status, booked_at, completed_at |
| `crm.appointments` | id | job, scheduled window, tech, status |
| `crm.quotes` | id | job, status, proposed/accepted/denied at, amount (internal) |
| `crm.invoices` / `crm.payments` | id | amount, paid_at, status (internal) |
| `crm.hub_notes`, `crm.hub_tags` | id | **Hub-owned** layer, author + timestamp, never synced to Sera |
| `crm.sync_runs` | id | kind (nightly/webhook/vault), counts, started/finished, error |

Every row carries `sera_updated_at` and `synced_at`, so each panel footer can show source and age. Analytics come from SQL views or RPCs over these tables (customers by ZIP, cohorts, membership flow) and are never reduced client-side. This is the same rule the property data follows.

## Hub code

- `src/domain/crm.ts`: types.
- `CrmRepository` in `src/repositories/types.ts`: `search(query)`, `get(id)`, `timeline(id)`, `facets()`, `summary(filter)`, `byZip(filter)`, `cohorts(filter)`, `membershipFlow(from,to)`, `worklist(kind)`. Plus a mock implementation in `src/repositories/mock/` and the Supabase one. `?simulate=` works as it does for the other repositories.
- Pages:
  - `/clients`: KPI counts, filters in the query string (territory, member status, last service, home decade, department), a paginated table, and CSV export for admins only.
  - `/clients/[id]`: profile, locations with property cards, memberships, jobs, quotes, invoices, timeline, Hub notes, and an "Open in Sera" link.
  - `/clients/analytics`: by-ZIP table and map, cohorts, membership flow, revenue by department. Each chart is SVG with a "View as table" option.
- Sync worker: a scheduled ECS task in the Hub's own runtime, following the RUNBOOK pattern. The Sera API credential goes in Secrets Manager. The worker writes `crm.sync_runs`, and `/imports` and `/integrations` show its status.

## Phases

1. **Backup first.** Create the `crm` schema with migrations, then the nightly pull, the webhook processor that drains the 1,537 waiting events, and the S3 vault dump. Done when a nightly run plus a restore test on a branch database rebuilds the same row counts.
2. **Clients list and profile.** Build the mock and Supabase repositories, `/clients`, `/clients/[id]` and role gating. Done when an operator can find any customer and see their timeline, and a viewer sees no contact fields.
3. **Analytics.** Property matching for `crm.locations`, then the by-ZIP, cohort, membership and revenue views and the `/clients/analytics` page.
4. **Hub layer.** Notes, tags and saved segments (`/segments`), and the work lists. All of these remain read-only toward Sera.

## Phase 1 status (2026-12-07)

Phase 1 runs on webhooks only, because no Sera API key is available yet. `api.sera.tech/v1` exists (customers, addresses, jobs, quotes, invoices and memberships, Bearer key), but no key is stored anywhere the Hub can reach.

- **Done, live in Supabase:** the `crm` schema, the event processor and the 5-minute cron job ([crm-sera-mirror.sql](../../../infra/supabase/crm-sera-mirror.sql)).
  - All 1,538 stored webhooks processed with 0 errors: 298 customers, 229 addresses, 242 jobs, 245 appointments, 341 quotes, 167 invoices, 176 payments and 88 memberships.
  - Before going live, a rolled-back dry run against the real events checked that replaying every event gives identical results.
- **Done, in code but not deployed:** `npm run crm:vault`, plus `CrmVaultTask` and its daily schedule in `infra/aws/phase0.yaml`.
- **Restore test, done 2026-12-08:** `crm-vault-restore.sql` (live) and `npm run crm:restore` load a vault into the separate `crm_restore` schema and compare row counts with the file. A rolled-back run against the live data produced identical counts and hashes for all three tables.
- **Still open for Phase 1:**
  - The vault has not run against S3 yet. The deployed staging stack predates `CrmVaultTask` and the `SupabaseSecretArn` parameter, and no Supabase server key is in Secrets Manager. It needs a stack deploy with that secret.
  - The mirror only knows customers seen since 2026-11-20. Earlier history and contact details need the Sera API key, or a CustomerContactReport export loaded into `public.sera_customers`.

## Phase 2 status (2026-12-07)

- **Done, live in Supabase:** `crm.client_summary` and the read functions `hub_clients_overview`, `hub_clients_search` and `hub_client_detail` ([crm-clients-api.sql](../../../infra/supabase/crm-clients-api.sql)), executable only by `service_role`. A rolled-back dry run against the live mirror returned 295 clients (4 merged), 69 active members, 163 paid invoices and 143 open quotes.
- **Done, in code:** `ClientRepository` (mock and Supabase), `/clients` and `/clients/[id]`, and the Clients entry in the sidebar in place of the `/people` coming-soon entry. Every signed-in role can open the pages; contact fields are stripped for viewers and analysts (`forRole` in `src/lib/crm/clients.ts`).
- **Known limits:** clients show by Sera ID because webhooks carry no names. "Open quotes" means proposed with no acceptance event; Sera sends no decline event, so some are closed in Sera. Search matches Sera IDs only until contact data is loaded.

## Phase 3 status (2026-12-08)

- **Done, live in Supabase:** [crm-clients-analytics.sql](../../../infra/supabase/crm-clients-analytics.sql) with `hub_clients_analytics` (weekly activity, return cohorts by first-visit month, service categories, revenue and quote mix) and `hub_clients_by_zip`. Property matching (`crm.match_export_locations`, daily cron) joins contact-export addresses to the property snapshot by ZIP and normalized street; a dry run matched 2 of 3 test addresses, the third being deliberately fake.
- **Done, in code:** `/clients/analytics`. Cohort cells stay "not yet" until the window can be observed; the first, partial week is marked.
- **Known limits:** by-ZIP and home-decade views use the CustomerContactReport of 2026-11-11 (loaded 2026-12-09); reload a newer export with `npm run crm:contacts`. Service categories show as Sera IDs until the Sera API provides names.

## Phase 4 status (2026-12-08)

- **Done, live in Supabase:** [crm-hub-layer.sql](../../../infra/supabase/crm-hub-layer.sql): notes, tags, segments, an append-only activity log and `hub_clients_worklist`; `hub_clients_search` filters by tag. A rolled-back dry run checked trimming, tag normalization, duplicate-name rejection and the work-list counts (4 failed payments, 26 quotes over 14 days, 28 members with no visit since the mirror began).
- **Done, in code:** tags and notes on `/clients/[id]` (operators and admins write; notes hidden from viewers and analysts), tag chips and "Save as segment" on `/clients`, `/segments` (now a real sidebar entry), and `/clients/work`.
- **Known limits:** "members with no visit in 12 months" counts only visits since 2026-11-20. Notes, tags, segments and the activity log are in the vault from version 2 (2026-12-09).

## Open questions

- **Sera API credential.** `analysis.sera_daily_jobs` says it was "loaded from the Sera API", so a credential exists somewhere. Where is it, and what scopes does it have?
- **Who writes `sera_events`?** We need to know which function receives the webhooks, so the processor builds on it and doesn't duplicate it.
- **`public.sera_customers` and `public."Sera Customers ARR"`** are both empty. The first was built for the CustomerContactReport xlsx export. Should the export stay as a one-off seed, and should the oddly named table be dropped?
- **Roles.** Which Cognito groups should see contact fields, and should anyone be able to export?
- **Vault retention.** Proposal: 35 daily and 12 monthly copies.

## Found along the way (not part of this plan)

Supabase reports **RLS disabled** on `analysis.homebase_weekly`, `analysis.weather_daily` and `analysis.sera_daily_jobs`. Anyone with the anon key can read and write them. The fix is below. It is not applied, because enabling RLS without policies blocks every role except the server key:

```sql
ALTER TABLE analysis.homebase_weekly ENABLE ROW LEVEL SECURITY;
ALTER TABLE analysis.weather_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE analysis.sera_daily_jobs ENABLE ROW LEVEL SECURITY;
```
