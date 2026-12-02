# ARR Hub developer handoff

**Draft for engineering review.** Implementation is pending approval.

ARR Hub will collect and maintain public property records, let operators gather additional homes through collection missions, and keep a sourced permit history for each parcel. The release also includes sales outreach and campaign automation, plus an AI mission assistant and Agent Studio. Existing SEO, AI search visibility, and Web Traffic reports remain part of the Hub.

**The Airoom token system is excluded from every phase.**

## Out of scope

| Exclusion | Boundary |
| --- | --- |
| **Airoom’s token system** | Exclude the wallet, balances, monthly grants, token packs, credits and debits, usage ledger, internal price tables, and `/admin/tokens`. Keep ARR’s Supabase sign-in sessions, server-side provider credentials, and existing SEO refresh budgets (`SEO_MAX_USD`). Mission request and runtime limits and AI provider limits are operational settings. |
| Contact enrichment and paid property feeds | Exclude owner contact discovery, third-party email and phone enrichment, Whitepages, ATTOM, Regrid, and live CRM sync. Sales uses eligible ARR contacts from approved lists and inbound forms. |
| Airoom data and identity migration | Exclude Airoom’s saved homes, contacts, users, credentials, historical missions, and customer persona files. Populate ARR with public parcel and permit records, ARR contacts, and ARR-approved knowledge. |
| Broader ARR integrations | Exclude pricing-app cutover, live weather and Sera demand, additional messaging channels, and geographic expansion beyond the Cook County pilot. |
| Unattended permit-triggered sends | Permit plays create reviewable opportunities or campaign drafts. An approved campaign can run a scheduled email sequence. |

References for the token boundary are the [Airoom token API](https://github.com/iNBest-cloud/Airoom_Outbound_Agents0726/blob/d5b4854920863d945ffcfc60f4a5dd27ab912f38/apps/api/src/api/modules/tokens/router.py) and the [ARR reporting runbook](../../RUNBOOK.md#refreshing-data).

## Baseline and architecture

The committed ARR baseline is `9f9a9e0`: an Astro app on the **Cloudflare Workers** adapter. SEO and Traffic snapshots live in Cloudflare KV (`seo:snapshot`, `traffic:snapshot`, plus dated backup keys written by `npm run snapshot -- push`). The `refresh-seo` and `refresh-traffic` GitHub Actions push to KV with `CLOUDFLARE_KV_TOKEN`. Separate, uncommitted Node/Render work exists outside the repository. **Choosing the web host is decision 1 below, and Phase 0’s size depends on it.** The Airoom reference is `dev` at `d5b4854920863d945ffcfc60f4a5dd27ab912f38`. Use its property normalization, fixtures, job behavior, and approval patterns as references and adapt them to ARR’s TypeScript app. [ARR repository](https://github.com/alwaysreadyrepair/ARR_INTELLIGENCE_HUB), [Pinned Airoom source](https://github.com/iNBest-cloud/Airoom_Outbound_Agents0726/tree/d5b4854920863d945ffcfc60f4a5dd27ab912f38)

This plan builds on the accepted Phase 2 design ([ADR 0001](../../adr/0001-property-data-platform.md), [property-data platform](../../INTELLIGENCE-HUB-DATA-PLATFORM.md)) and changes it in one place: Phase 5 stores ARR contacts (see the ADR amendment in Phase 5).

- **Web application.** Use ARR’s existing Astro app and Supabase Auth on the host chosen in decision 1. Server routes authorize requests, validate inputs, and create jobs; a browser request never runs an import or a send. New sections have independent readiness controls, built on the existing gating in `src/lib/access.ts`, so property rollout does not enable mock market, weather, or project pages.
- **Property data.** Use ARR-owned Supabase Postgres schemas for canonical properties, source history, jobs, and permits. Store raw source artifacts and staging inputs in the private object store the ADR names (R2), or Supabase Storage if decision 1 moves off Cloudflare. Cook County blocks datacenter IPs, so **Cook jobs run on the office runner by default** (outbound-only, least-privilege `ingestion_runner` role). A cloud worker only claims jobs from sources that allow datacenter traffic. The property worker stays independent of the web process so requests and restarts do not interrupt collection.
- **Sales and AI.** Use a separate queue and restricted worker for email delivery. Keep model and mail provider secrets server-side. AI proposals, message review, and sending have distinct permissions and records.
- **SEO and Traffic.** Preserve snapshot readers, provider settings, refresh workflows, and backup history. Reporting stays available through its snapshot readers if property or sales services are unavailable.

| Area | Proposed entry points | Data responsibility |
| --- | --- | --- |
| Property registry | `/properties`, `/properties/[id]`, `/coverage`, `/quality` | Parcels, addresses, building cards, observations, corrections, and coverage |
| Imports and missions | `/imports`, `/imports/new`, `/missions`, `/missions/[missionId]` | Input files, job state, validation, checkpoints, and exact saved mission membership |
| Permits and signals | Property detail, `/signals` | Permits, per-source checks, and signals |
| AI tools | Mission draft panel in `/missions`, `/studio`, AI connection settings | Editable proposals, persona and knowledge versions, test results, and publication history |
| Sales | `/campaigns`, `/plays`, `/messages`, `/inbound`, sender settings | Contacts, eligibility, plays and matches, audiences, draft versions, approvals, sends, provider events, and replies |

Missions live at `/missions`, not `/outreach`, so property collection is not confused with sales outreach.

**Permissions.** Roles are the existing `viewer`, `analyst`, `operator`, `admin` (`app_metadata.hub_role`). Viewers read allowed records. Analysts use reporting and audit views within their access. Operators prepare imports, run missions and permit checks, and draft AI content and campaigns. Admins can apply audited property corrections, publish Studio versions, configure senders, activate plays, and approve campaign launch. Enforce permissions twice: `authorize(user, action)` in server endpoints and RLS in Postgres. In production, operator and admin write policies require an MFA session (`aal2`). **Every mutation writes a `governance.audit_events` row** (actor, action, target, detail, request ID). Workers use scoped database roles, never `service_role`. Keep public inbound forms, unsubscribe endpoints, and verified provider callbacks narrowly scoped.

## Delivery phases

### 0. Preserve SEO and Web Traffic

1. Settle decision 1. If the Hub stays on Cloudflare, this phase only adds readiness controls and the baseline capture below. If it moves to Render, this phase also covers the migration and is estimated separately:
   - replace the KV snapshot readers with the new store, keeping the `SeoSnapshot` and traffic snapshot shapes;
   - copy the live `seo:snapshot` and `traffic:snapshot` keys and every dated backup key out of KV;
   - port `npm run snapshot -- pull|push`, including its “refuse if live changed” and backup-before-push behavior;
   - update `refresh-seo.yml` and `refresh-traffic.yml` and their secrets;
   - port `src/middleware.ts` env access (`cloudflare:workers`) and the deploy runbook.
2. Capture known-good SEO and traffic snapshots, collection timestamps, representative report pages, and SEO CSV exports. Preserve `SEO_DATA_SOURCE`, `TRAFFIC_DATA_SOURCE`, the snapshot backup procedure, and the refresh workflows.
3. Add readiness controls to property, import, mission, AI, and sales entry points. Enable each section when its backing services are ready.

**Acceptance.** The same input snapshots produce the same displayed figures, timestamps, and representative exports before and after the integration (and before and after a host move). Simulate a property database failure and verify authenticated SEO and Traffic routes still work. [ARR snapshot runbook](../../RUNBOOK.md#refreshing-data), [Current route gating](../../../src/lib/access.ts)

### 1. Build the property registry

1. Add a durable property record keyed by the unique pair `(jurisdiction, normalized_pin)`. Keep PINs as text to preserve leading zeros. Store searchable addresses and separate assessor building cards so several buildings on one parcel remain distinguishable. Keep absent facts explicitly unknown.
2. Preserve source observations and field decisions alongside the current record. Include dataset, source record ID, release date, collection time, and ingestion run. Record distinct conflicts and treat matching values as corroboration. An admin correction records the previous value, replacement, actor, reason, and effective date. Later observations preserve the active correction and remain reviewable.
3. Connect property search, property detail, Coverage, and Quality to real repositories. Show missing-field counts and source freshness. Calculate coverage percentages where the source provides a credible denominator.

**Acceptance.** Address and PIN searches return the same parcel. Reimporting the same source creates neither a second parcel nor duplicate history. A changed source value is traceable, multiple building cards are retained, and an active manual correction survives a refresh. [ARR property model](../../INTELLIGENCE-HUB-DATA-PLATFORM.md#3-database-model), [Airoom property observations](https://github.com/iNBest-cloud/Airoom_Outbound_Agents0726/blob/d5b4854920863d945ffcfc60f4a5dd27ab912f38/db/schema/100_property_observations.sql)

### 2. Add imports and collection missions

**File imports.** Start with Cook assessor CSV in one approved territory. Stage and validate the upload, record row-level rejects, and show a dry run with prospective inserts, updates, and unchanged rows. Confirm against the reviewed file fingerprint and import scope. Publish accepted data through the background worker and link it to the import job.

**Collection missions.** A mission selects a supported ZIP or township, residential criteria, a target number of **new homes saved**, and bounded request and runtime limits. Use the same registry validation and publishing logic as file imports.

Preview is a web request, and Cook is only reachable from the office runner, so **preview never calls a source live**. It returns current ARR matches, coverage warnings, and a source candidate estimate from a server-side area catalog refreshed by the runner, labelled with the catalog’s age. Where no estimate exists, preview says so. A zero local count can still allow discovery in a supported area.

| Mission operation | Proposed behavior |
| --- | --- |
| Preview | `POST /api/missions/preview` validates criteria and territory and returns coverage, separate estimates with their age, and warnings. |
| Start | `POST /api/missions` atomically records the mission and first job. Reusing the same idempotency key for the same input returns the existing run. |
| Track and control | Mission detail exposes status, counts, and paginated results. Pause and stop take effect at a safe checkpoint. Resume continues the existing mission. If no runner has claimed the job or renewed its lease within a set time, the page shows “waiting for office runner” with the runner’s last heartbeat. |
| Save and explain results | Persist the exact membership and source evidence for each mission. Only count a new home after a successful registry insert. Display scanned rows, existing matches, updates, new saves, skips, and the completion or early-stop reason. |

Use a leased worker, durable checkpoints, and retry-safe batches. Link mission results to canonical property records. Validate Cook access from the office runner before staging sign-off.

**Acceptance.** A dry run leaves the published registry untouched. Pause and resume a mission, then reconcile exact results to database records. An overlapping run creates no duplicate homes. Exercise invalid scope, source failure, budget exhausted, runner offline, and restart during a batch. [ARR jobs and runner design](../../INTELLIGENCE-HUB-DATA-PLATFORM.md#4-import-job-lifecycle), [Airoom mission API](https://github.com/iNBest-cloud/Airoom_Outbound_Agents0726/blob/d5b4854920863d945ffcfc60f4a5dd27ab912f38/apps/api/src/api/modules/outbound/missions/router.py#L57)

### 3. Add permit refresh and signals

1. Queue a historical permit check for every newly published parcel, including homes added through missions. Start with Cook Assessor permits. Support on-demand checks and scheduled incremental refresh with a durable checkpoint per source. New parcels receive historical checks even when a bulk checkpoint has already advanced.
2. Key permit records by parcel, source, and stable source record ID. Store the matched PIN, issue date, status, category, and source link. Track the latest attempt and last successful check per parcel and source, including checks that return zero permit rows. Show **found**, **checked with no match**, **unsupported**, and **failed** as separate outcomes. Keep prior permits and the last successful timestamp when a refresh fails.
3. Record deduplicated signals for qualifying recent permits. Historical backfill supplies history but does not create signals. Play matching against contacts is part of Phase 5.

**Acceptance.** A newly saved parcel surfaces a known permit dated before the bulk checkpoint, with its source visible on the correct home. Retrying the refresh creates no duplicate record or signal. Source failure preserves prior history. [Airoom permit worker](https://github.com/iNBest-cloud/Airoom_Outbound_Agents0726/blob/d5b4854920863d945ffcfc60f4a5dd27ab912f38/apps/worker/src/worker/permit_sync.py)

### 4. Add the AI mission assistant and Agent Studio

1. Convert plain-language mission requests into editable form fields. Return proposed criteria, unmapped requirements, and warnings. Use the same deterministic validator and preview as the manual form. The operator reviews the fields and starts the mission.
2. Support `persona.md` and `knowledge/*.md`, draft editing, a diff against the published version, synthetic tests, immutable published versions, and history. Seed with ARR-approved service information and FAQs. An admin publishes the exact revision reviewed.
3. Provide AI connection status, server-side credential handling, timeouts, and bounded retries. Keep manual mission editing usable when the AI provider is unavailable.

**Acceptance.** An unsupported area in a model proposal produces a warning and creates zero jobs. A Studio test creates zero sends. Editing a reviewed Studio draft invalidates its earlier publication approval. Every published version is immutable and retrievable by ID. [Airoom mission drafting](https://github.com/iNBest-cloud/Airoom_Outbound_Agents0726/blob/d5b4854920863d945ffcfc60f4a5dd27ab912f38/apps/api/src/api/modules/outbound/missions/router.py#L68), [Airoom Agent Studio API](https://github.com/iNBest-cloud/Airoom_Outbound_Agents0726/blob/d5b4854920863d945ffcfc60f4a5dd27ab912f38/apps/api/src/api/modules/agent_config/router.py#L43)

### 5. Add sales outreach, plays, and campaign automation

0. **Amend ADR 0001 before building.** The platform design says the property database holds public-record data only and contacts are never joined into it. This phase changes that. The amendment must cover:
   - contacts in their own `sales` schema with their own RLS, never readable through property views or public endpoints;
   - the contact-to-parcel link table as the only join, created only from a verified relationship;
   - retention for contacts, messages, and provider events, and how deletion requests are handled while keeping the minimum opt-out and suppression record needed to honor them.
1. **Contact intake and qualification.** Import approved ARR contact lists and accept public inbound form submissions. Store source and eligibility evidence, rate-limit and deduplicate submissions, and require a verified relationship before linking a contact to a parcel. Qualification uses configurable rules, and each contact shows which rules it passed or failed. **No numeric lead score**, in line with the Hub’s rule against composite scores. Public parcel and permit records alone do not qualify a recipient.
2. **Plays.** Match Phase 3 signals to parcels with linked, eligible contacts. Each permit and play combination yields one reviewable match or campaign draft. A play with no eligible contact produces no draft.
3. **Campaign preparation and review.** Support saved audiences, verified sender setup, drafts, email sequences, scheduling, and review. Record the published Studio version used for generated copy. Pin approval to the exact audience snapshot, copy, Studio version, sequence, and sender. A material change returns the campaign to review. Operators prepare the work and admins approve launch.
4. **Dispatch.** Recheck eligibility, opt-outs, suppression, sender readiness, and campaign state immediately before sending. Use a durable send identity for each campaign, recipient, and step. Reconcile uncertain provider outcomes before retrying. Keep campaign pause and the global sending switch independent of property collection and reports.
5. **Delivery and replies.** Verify provider callbacks, deduplicate provider events, and show delivery, bounces, replies, and opt-outs. A reply, opt-out, or hard bounce stops subsequent steps. Store the sender, approval, and outcome in the audit trail.

**Acceptance.** With a test provider or approved internal recipients, prove draft → review → approved send → reply. Test audience or copy changes after approval, an opt-out after scheduling, duplicated provider events, an ambiguous dispatch retry, and a paused campaign. A play with no eligible contact never queues a message. A campaign draft records the Studio version used. Contacts are not readable through any property route or view. Verify the expected audit events and zero duplicate sends. [Airoom play review](https://github.com/iNBest-cloud/Airoom_Outbound_Agents0726/blob/d5b4854920863d945ffcfc60f4a5dd27ab912f38/apps/api/src/api/modules/plays/router.py#L116), [Airoom inbound form API](https://github.com/iNBest-cloud/Airoom_Outbound_Agents0726/blob/d5b4854920863d945ffcfc60f4a5dd27ab912f38/apps/api/src/api/modules/inbound/router.py), [Airoom email review](https://github.com/iNBest-cloud/Airoom_Outbound_Agents0726/blob/d5b4854920863d945ffcfc60f4a5dd27ab912f38/docs/email-review-loop.md)

## Release verification and rollback

| Gate | Evidence required |
| --- | --- |
| Local and CI | `npm test`, `npm run check`, and `npm run build` pass on the agreed baseline and after each phase. Database integration tests cover roles, `aal2` write policies, audit inserts, parcel uniqueness, dry-run isolation, job recovery, contact isolation, and send deduplication. |
| Staging property pilot | An operator publishes an assessor file, runs a collection mission through the office runner, and opens a newly saved home to verify its source history and permit outcome. Reconcile mission counts with database rows and rerun the SEO and Traffic baseline checks. |
| Staging AI and sales pilot | Verify mission drafting, Studio publication, inbound intake, play matching, campaign approval, sending, replies, and opt-outs. Pause dispatch and verify that property jobs and reporting continue. |
| Production rollout | Apply additive migrations first. Enable property reads, collection and permits, AI, and sales in separate steps. Verify the matching routes, jobs, and report snapshots after each step. |
| Rollback | Pause dispatch and relevant job intake, then disable the affected routes or features. Preserve published records, audit history, provider receipts, opt-outs, and reporting snapshots. Resume jobs from durable checkpoints after reconciliation. |

## Decisions before implementation

1. **Web host and baseline.** Stay on Cloudflare Workers (the committed `9f9a9e0`) or move to Node on Render (the uncommitted work). If Render, commit that work, agree on its revision as the branch point, and estimate the Phase 0 migration.
2. **Pilot territory and first source.** Select the initial Cook County ZIPs or township and validate the assessor file and permit feed against it from the office runner.
3. **Office runner.** Name the machine and its owner, and agree on uptime expectations, since missions and Cook permit checks wait for it.
4. **ARR contact data (ADR amendment).** Approve contacts in the Hub database, confirm the approved contact lists, inbound form fields, requirements for linking a contact to a parcel, eligibility rules for each campaign audience, and retention.
5. **Providers.** Select the initial email and AI providers and identify the owner of sender and provider configuration.

The proposed first release uses an ARR-owned registry seeded from public records, a single email provider, and explicit admin approval for campaign launch. Engineering estimates can be added once the host, pilot territory, office runner, and provider choices are agreed.
