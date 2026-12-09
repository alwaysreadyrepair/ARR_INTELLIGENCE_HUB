# ARR Hub on AWS

The Astro Node service runs on ECS Fargate, uses Cognito for staff sign-in, and stores SEO and Web Traffic snapshots in private, versioned S3. Property data and property snapshot requests use the existing Supabase project. No database migration is required.

## Stage the AWS service

1. Confirm the ARR AWS account, region, HTTPS hostname, an issued ACM certificate for that hostname, and two public subnets in different Availability Zones in the same VPC. The ALB handles inbound HTTPS. Tasks get outbound IPv4 for ECR, Cognito, S3 and report providers. Their security group accepts web traffic only from the ALB.
2. Deploy [registry.yaml](../infra/aws/registry.yaml) once per account and region. Authenticate Docker to the resulting ECR registry. Build and publish an immutable release image using a unique tag. Use the same hostname in the image and stack. Fetch the published digest from ECR before deploying.

   ```bash
   aws cloudformation deploy --stack-name arr-hub-images --template-file infra/aws/registry.yaml

   ARR_HUB_REPOSITORY_URI=$(aws cloudformation describe-stacks --stack-name arr-hub-images \
     --query "Stacks[0].Outputs[?OutputKey=='RepositoryUri'].OutputValue | [0]" --output text)
   aws ecr get-login-password | docker login --username AWS --password-stdin "${ARR_HUB_REPOSITORY_URI%%/*}"

   docker buildx build --platform linux/amd64 --build-arg HUB_ORIGIN="https://$ARR_HUB_HOSTNAME" \
     --tag "$ARR_HUB_REPOSITORY_URI:$ARR_HUB_RELEASE_TAG" --push .

   aws ecr describe-images --repository-name arr-hub-images \
     --image-ids "imageTag=$ARR_HUB_RELEASE_TAG" --query 'imageDetails[0].imageDigest' --output text
   ```

3. Deploy [phase0.yaml](../infra/aws/phase0.yaml). Set `ARR_HUB_IMAGE_URI` to the ECR repository URI followed by `@sha256:…`. Apply account and region explicitly through the CLI profile. The refresh tasks and schedules are defined, and the schedules start disabled.

   ```bash
   aws cloudformation deploy --stack-name arr-hub-staging --template-file infra/aws/phase0.yaml \
     --capabilities CAPABILITY_IAM --parameter-overrides \
     EnvironmentName=staging HubHostname="$ARR_HUB_HOSTNAME" CertificateArn="$ARR_HUB_CERTIFICATE_ARN" \
     VpcId="$ARR_HUB_VPC_ID" PublicSubnets="$ARR_HUB_PUBLIC_SUBNETS" ImageUri="$ARR_HUB_IMAGE_URI"
   ```

4. Point the staging hostname at the `LoadBalancerDnsName` output. Use an alias in Route 53 or a CNAME at the DNS provider for a subdomain. `/api/health` should return HTTP 200 with `{"ok":true}`. A signed-out HTML request to `/seo` should redirect to sign-in. An unauthorized API request should return 401.
5. Seed the two S3 snapshots and verify with an authorized staging user. Compare the existing report timestamps, figures and sample CSV exports against the captured baseline. Confirm sign-out and that mock property sections stay hidden. Exercise the refresh jobs manually in staging before enabling schedules.

## Existing property and weather data

Store the Supabase server API key as a raw Secrets Manager value and pass its ARN as `SupabaseSecretArn`. Pass the same project's HTTPS origin as `SupabaseUrl`. Weather uses public National Weather Service forecasts and alerts with NOAA NCEI station history and 1991–2020 climate normals. To select Visual Crossing instead, set `WeatherProviderSecretArn` to the Secrets Manager ARN of its API key. Use the default Secrets Manager key. The ECS web execution role reads only the specified secrets. The reporting tasks do not receive those credentials.

Sign in on the new account's staging endpoint. Compare the live property count, a filtered search, one property detail, coverage totals, a market profile and the snapshot status with Cloudflare. Verify that staff outside the admin group cannot request a property snapshot refresh. Use existing request history to verify sync in the shared database without starting a test refresh.

## Refresh Cook County permit history

The property detail joins its Supabase PIN to a private AWS snapshot of the Cook County Assessor's public permit dataset. The export reads public fields only. A successful lookup with no matching records differs from an unavailable snapshot or a county outside the feed. Permit history on list and market filters requires a separate property snapshot update.

Run `python3 scripts/build-cook-permit-snapshot.py "$ARR_HUB_PERMIT_EXPORT_DIRECTORY"` from a machine with access to the county's public API. Give it a new directory outside the checkout. Verify the reported counts and use the `release` from the resulting `current.json`. For the target environment's private snapshot bucket, upload all shards under `<environment>/permits/cook/releases/<release>/`, check the number of uploaded objects against `current.json`'s `prefixes`, and publish `current.json` under `<environment>/permits/cook/` last. Use a conditional S3 write with `If-None-Match: *` for the first publication and `If-Match` with the prior pointer's ETag for later refreshes. The pointer is versioned and older releases remain available for rollback.

Verify a property with known permits, a Cook County property with no matches, and a property outside Cook County in staging before publishing the same release to production.

### Rebuild the Cook HVAC counts

Rebuild the count after publishing a new Cook permit release or refreshing the service-area property snapshot. Run `node --experimental-strip-types scripts/build-cook-hvac-coverage.ts /tmp/cook-hvac-coverage.json` with the target `SNAPSHOT_ENVIRONMENT`, `SNAPSHOT_BUCKET`, `SUPABASE_URL`, and server credential configured. Give the builder a new output filename. It reads the active Cook ZIPs, matches dated HVAC permits using the same classification as the property detail, and checks that neither source changed during the join.

Publish the output as `<environment>/permits/cook/releases/<permitRelease>/service-area-hvac.json`. Use `If-None-Match: *` for the first publication and `If-Match` with the current object's ETag for a rebuild. Overview and Markets show the number of homes and permit records among the eligible Cook parcels. A changed property refresh timestamp or permit release makes the old count unavailable until the matching summary is published.

## Refresh the Naperville permit pilot

The City of Naperville permit feed covers issued permits for verified residential parcels in the DuPage County parts of 60540, 60563, 60564 and 60565. The permit panel reports the earliest date in the release. The public feed and this parcel pilot provide partial history. Year built, equipment details and permit completion require their own source records.

Run `python3 scripts/build-naperville-permit-snapshot.py "$ARR_HUB_NAPERVILLE_EXPORT_DIRECTORY"` with a new directory outside the checkout. The script downloads public source fields, matches exact DuPage PINs and townships, and produces `parcels.json` and the permit shards. Keep `parcels.json` local for the existing Supabase parcel and primary-address import. Publish the shards and manifest using the same procedure as Cook County under `<environment>/permits/naperville/`. Add or activate only the matching DuPage pilot ZIP rows in `service_area_zips`, then run the existing Hub snapshot refresh. Verify the same Supabase project, counts by ZIP, a matched permit record and a parcel with no matching permits.

## Publish the Lombard permit archive

Download the Village of Lombard’s public [2017–2021 permit archive](https://www.arcgis.com/home/item.html?id=38f74646cf0f48dea1220c9fc769f798). Extract the service definition with a 7-Zip-capable archive tool. With Pyogrio installed in an isolated Python environment, run `python3 scripts/build-lombard-permit-snapshot.py /path/to/permits_17-20.gdb "$ARR_HUB_LOMBARD_EXPORT_DIRECTORY"`. The builder reads original issuer dates and work categories. It looks up each original site address in the public county parcel file and excludes ambiguous address matches. The snapshot contains no applicant contact fields.

Upload only the manifest and permit shards to the private `<environment>/permits/lombard/` path. Import the verified parcel and primary-address rows into the existing Supabase project and refresh the existing coverage index for ZIP 60148. Check a matched HVAC permit, an empty property history and the archive’s end date before rolling out.

### Refresh the municipal HVAC counts

After either municipal permit release or the service-area property snapshot changes, use the same environment settings as the Cook aggregate and run `node --experimental-strip-types scripts/build-cook-hvac-coverage.ts /tmp/naperville-hvac.json naperville` and `node --experimental-strip-types scripts/build-cook-hvac-coverage.ts /tmp/lombard-hvac.json lombard` with new output paths. The count includes active DuPage parcels present in each published municipal release. Each report gives the number of parcels checked, distinct homes with a date and HVAC match, and dated permit records. For Naperville, the end date is the last dated record in the matched release. For Lombard, the source provides the archive end date.

Publish each summary to `<environment>/permits/<issuer>/releases/<permitRelease>/service-area-hvac.json`, using the same conditional writes as for Cook. Verify the separate counts and date ranges on Overview and Market Intelligence, then select the DuPage and Will filters to check their scope. Will currently has public records lookups and lacks a reconciled issued-permit export for its active service area. The Hub uses an unavailable state for Will pending an issuer-level export with a defined period and matching parcel or site address.

### Refresh the Will County HVAC subtotal

The Hub rematches the reviewed Will County Land Use permits against the active service-area parcel snapshot each time Overview or Market Intelligence loads. A property refresh requires no separate permit job or republication. The match requires the exact full county PIN and ZIP, including leading zeros and unit suffixes.

Store reviewed county-issued standalone residential HVAC records in the private snapshot bucket at `<environment>/permits/will-county/issued-residential-hvac.json`. The object has `version: 1`, a `reviewedOn` calendar date and `records` with `permit`, `pin`, `zip` and `issuedOn` strings. Use one row per county permit with an explicit issue date, including permits that currently have no exact parcel match. A new county records review can replace the object using the previous object's ETag. Village records have separate issuers and stay outside this subtotal.

## Cognito users

Cognito is invite-only with the `viewer`, `analyst`, `operator` and `admin` groups. These roles currently see the same read-only pages. Copy approved user email addresses and role assignments from the existing ARR identity source into the new pool using the `CognitoUserPoolId` output. Existing passwords and sessions are replaced with a new Cognito invitation and sign-in. Test an authorized user and an account with no ARR group before cutover. The production template requires authenticator MFA for every staff role.

For offboarding, disable the Cognito user and revoke their sessions. An already-issued access token can remain valid in the Hub until its 15-minute expiry. Recover a password through Cognito or an AWS administrator.

## Internal alert email

The Hub emails ARR staff only, through Amazon SES (`src/lib/alerts/`). The rules are in code, not config: every recipient and the sender must be plain `@arrhvac.com` addresses (one outside address refuses the whole send), and nothing is sent between 21:00 and 07:00 Chicago. Every attempt (sent, held for quiet hours, refused, failed, not set up) is written to the `AlertLogTable` DynamoDB table and shown on `/settings/alerts`, where admins can send a test.

To turn it on:
1. Verify the `arrhvac.com` domain identity in SES in the stack's Region (DKIM records in DNS) and request production access, so SES can send to unverified inboxes.
2. Deploy the stack with `AlertFromAddress` (for example `hub-alerts@arrhvac.com`) and `AlertRecipients` (comma-separated `@arrhvac.com` addresses; decision 8 in the Dec 8 handoff). The web role may call `ses:SendEmail` only on that identity with an `@arrhvac.com` sender.
3. Open `/settings/alerts`, send a test alert during the day, and check it arrives and is logged as Sent.

## ARR AEO tracker

Under SEO & AEO, **AEO tracker** monitors `alwaysreadyrepair.com`. An administrator can run free crawler and readiness checks directly from the report. Those immediate results are shown on the current page. Published results and answer history use the independent `<environment>/aeo/snapshot.json` object.

- **Free collection.** Run `npm run aeo:refresh` locally to write `.aeo/snapshot.json`. Set `SEO_DATA_SOURCE=snapshot` and `SNAPSHOT_STORE=local` to see it in the Hub.
- **Publish to AWS.** Deploy `infra/aws/aeo-refresh.yaml` with the Hub snapshot bucket, log group and the three secret ARNs. Use the resulting task definition in the Hub cluster and override the `refresh` command with `node --experimental-strip-types scripts/refresh-report.ts aeo --first-run` to seed the snapshot. Use the same command without `--first-run` on later refreshes. The AEO task is run on demand. The AEO collector uses versioned, conditional publication.
- **Paid answer samples.** Preview the selections in the Hub or run `npm run aeo:refresh -- --answers --engines=chatgpt --languages=en --repeats=1 --dry-run`. This preview makes no provider requests. Once the run is approved, add the same selection flags and `--max-samples=8` for this example to the AEO task command in place of `--dry-run`. The sample cap bounds answer requests. Provider charges depend on token and search usage. Run one paid AEO task at a time to avoid sampling twice before publication. A local `aeo:refresh` run uses the same options and writes the local snapshot for review.
- **Coverage.** ChatGPT, Claude and Grok track mentions and provider-supplied source URLs. Gemini tracks mentions through the Gemini API. Its citation fields are blank because [Google's Search Grounding terms](https://aistudio.google.com/docs/terms#grounding-with-google-search) restrict automated analysis and collection of grounded results. A run with at least one completed answer keeps its failed-sample counts. A run with zero completed answers exits with an error and preserves the prior snapshot.
- **Production credentials.** In [Secrets Manager in us-east-1](https://us-east-1.console.aws.amazon.com/secretsmanager/listsecrets?region=us-east-1), choose **Other type of secret**. Use the following formats and pass the secret ARNs to the reporting stack when deploying the tracker. The web task reads the published snapshot.

  | Secret name | Secret format | Reporting stack parameter |
  | --- | --- | --- |
  | Existing SEO provider secret, or `arr-hub/reporting/production/seo` | JSON fields `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`. | `SeoProviderSecretArn` |
  | `arr-hub/reporting/production/aeo-grok` | Raw xAI API key in the **Plaintext** tab | `AeoGrokSecretArn` |
  | `arr-hub/reporting/production/aeo-gemini` | Raw Gemini API key in the **Plaintext** tab | `AeoGeminiSecretArn` |

  For local collection, put the keys in the ignored `.env` file as `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `XAI_API_KEY` and `GEMINI_API_KEY`. Set `XAI_MODEL` or `GEMINI_MODEL` to override their defaults.

## Seed reporting snapshots

Capture the current authoritative SEO and traffic JSON and any available dated backups before switching hosts. In the former deployment these were KV keys `seo:snapshot` and `traffic:snapshot`. Use the actual legacy namespace IDs and read credentials from the operator's configured environment. Save originals outside the working snapshot folders and compare their SHA-256 hashes after transfer. Archive dated source files privately under `legacy/` in the destination bucket as needed. Keep staging and production in their own buckets.

Set `AWS_REGION` and `SNAPSHOT_BUCKET` (the `SnapshotBucketName` stack output). Use a staging or production AWS profile appropriate to the target. The following illustrates seeding staging SEO using an exported file:

```bash
SNAPSHOT_ENVIRONMENT=staging npm run snapshot -- pull seo staging --first-run
cp "$ARR_HUB_EXPORTED_SEO_JSON" .seo/snapshot.json
SNAPSHOT_ENVIRONMENT=staging npm run snapshot -- push seo staging --first-run
```

Repeat for traffic with `traffic` and `.traffic/snapshot.json`. A first-run pull checks that the target is absent and moves any pre-existing local working file to a dated backup path. First-run push uses a conditional first write. Current objects are `staging/seo/snapshot.json` and `staging/traffic/snapshot.json` in the staging bucket. The production bucket uses the `production/` prefix.

## Refreshing data

**Staging and production scheduling.** Supply the two Secrets Manager ARNs to the stack. Use the default Secrets Manager key for these secrets. The SEO secret is a JSON object with `GSC_SERVICE_ACCOUNT`, `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`. Set optional values to empty strings. The second secret is the raw read-only `CLOUDFLARE_API_TOKEN` for the public website. The web task does not have access to either secret.

Run the refresh task definitions using the cluster, task definition and security group outputs. Use the service's subnets and enable public IP assignment. Inspect the ECS exit status and CloudWatch logs under the reported log group. The SEO refresh task only runs the free site audit and Search Console steps. Then enable staging schedules with `EnableRefreshSchedules=true`. `EnableTrafficRefreshSchedule=true` turns on the free Traffic refresh alone, as production runs it. Traffic runs daily at 10:00 UTC and SEO runs Mondays at 11:00 UTC.

The legacy GitHub workflows use the previous release while `REFRESH_ENABLED=true`. Turn that repository variable off when switching production schedules to AWS so the two schedulers do not duplicate provider calls.

**Site performance.** The production [site performance stack](../infra/aws/site-performance.yaml) runs the PageSpeed Insights and Chrome UX Report collector on ECS daily at 5:30 a.m. Central. Supply the production cluster, public subnets, security group and versioned snapshot bucket. Supply the ARN of the Secrets Manager JSON secret with `GOOGLE_PERFORMANCE_API_KEY` restricted to the two Google APIs. Use the default Secrets Manager encryption key.

When releasing a collector change, set `CollectorImage` to the new immutable Hub image digest and carry forward the deployed `ScheduleState`. Verify both provider entries in `/ecs/arr-hub-production-site-performance` and compare the updated values on **SEO → Site audit**. Providers publish independently and each uses the versioned SEO snapshot. A full legacy SEO refresh carries the performance data forward.

**Manual publication.** Pull the current snapshot, run the collector, and push. The helper runs that sequence and publishes only if the file changes. A partial refresh preserves prior data for failed steps and returns a failing exit status after publishing any changed snapshot. Use separate checkouts if working on two environments at the same time.

```bash
SNAPSHOT_ENVIRONMENT=staging npm run refresh:publish -- seo
SNAPSHOT_ENVIRONMENT=staging npm run refresh:publish -- traffic
```

**Snapshot rollback.** Find the desired S3 version ID in the bucket's object versions and use `npm run snapshot -- rollback seo staging <version-id>`. Rollback makes the specified version current through a conditional write. The operator needs permission to read prior versions and publish. Routine refresh tasks can read and write the current object for their report only. Web tasks can read both current objects.

## Client mirror and vault (Sera)

Sera remains the system of record. The Hub only reads from it. The Supabase edge function `sera-webhook` verifies each Sera webhook and stores it verbatim in `public.sera_events`. [crm-sera-mirror.sql](../infra/supabase/crm-sera-mirror.sql) builds the private `crm` schema on top of those stored events:

- The `crm-process-sera-events` pg_cron job runs every five minutes. It merges new deliveries into `crm.sera_records`, one row per Sera record. A newer event's value wins, and an older event only fills fields that are empty, so events can be replayed safely. Typed views sit on top: `crm.customers`, `crm.appointments`, `crm.quotes`, `crm.invoices`, `crm.payments` and `crm.memberships`.
- Each event's result is recorded on its row. To check progress, look at `processed_at` and `process_error` on `public.sera_events`, and at `crm.sync_runs`. To replay an event, set its `processed_at` back to null. Lock conflicts are left unprocessed and retried on the next run. An event type the processor doesn't handle is recorded with an error, and the other events keep processing.
- Only `service_role` can read the `crm` schema and the export functions. Webhooks don't carry names or contact details. Those come from the CustomerContactReport export (`public.sera_customers`), and later from the Sera API (`api.sera.tech/v1`, Bearer key, not configured yet).
- The `/clients` pages read three functions from [crm-clients-api.sql](../infra/supabase/crm-clients-api.sql): `hub_clients_overview`, `hub_clients_search` and `hub_client_detail`, over the `crm.client_summary` view. They are read-only and executable only by `service_role`. Re-apply the file after changing the view; the mock repository mirrors the same rollups in `src/lib/crm/clients.ts`.
- Apply the SQL files in this order: `crm-sera-mirror.sql`, `crm-contact-export.sql`, `crm-hub-layer.sql`, `crm-clients-api.sql` (its search filters by Hub tag), `crm-clients-analytics.sql`, `crm-clients-members.sql`, `crm-vault-restore.sql`. Every one is re-appliable.
- `/clients/analytics` reads `hub_clients_analytics` and `hub_clients_by_zip` from [crm-clients-analytics.sql](../infra/supabase/crm-clients-analytics.sql). The by-ZIP view needs a CustomerContactReport in `public.sera_customers`; the `crm-match-export-locations` pg_cron job (09:30 UTC daily) matches export addresses to `hub_service_property_snapshot` by ZIP and normalized street address into `crm.export_locations`. To match right after loading an export, run `select crm.match_export_locations();`.
- To load a CustomerContactReport, export it from Sera as CSV and run `npm run crm:contacts -- --file <export.csv>` (add `--dry-run` to parse and count only). It needs the Supabase server key and prints counts only. The export has one row per customer location; [crm-contact-export.sql](../infra/supabase/crm-contact-export.sql) keys rows by customer and location, stages the whole file and swaps it in with one transaction, so a failed load leaves the previous export in place. Address matching runs separately (the 09:30 UTC job, or `select crm.match_export_locations();` in the SQL editor), because it is too slow for an API call. The by-ZIP panel dates the data by the export's own date from its file name, not the day it was loaded. Members are rows whose member status is `Current`.
- Notes, tags, saved segments and their activity log live in [crm-hub-layer.sql](../infra/supabase/crm-hub-layer.sql) (`crm.hub_notes`, `crm.hub_tags`, `crm.hub_segments`, append-only `crm.hub_activity`). They are Hub-owned and never sent to Sera. Only operators and admins write them; the local dev stub writes only to mock data. `hub_clients_worklist` serves `/clients/work`.
- `/clients/members` reads `hub_clients_memberships` from [crm-clients-members.sql](../infra/supabase/crm-clients-members.sql): every membership with the member's last visit, plus the membership events. The lists and monthly counts are computed in `src/lib/crm/members.ts`; tune-up seasons and list windows are in `src/data/clients/membership-terms.ts` (confirm against Sera's plan terms).

The vault is the backup to restore from. `npm run crm:vault` reads the mirror, the raw events, the contact export and the Hub's own notes, tags, saved segments and activity log through `public.crm_vault_page`, checks that the file reads back correctly, and writes one gzipped JSON file to `<env>/crm/vault/<day>/<time>.json.gz` in the snapshot bucket. It never overwrites a file. Add `-- --out file.json.gz` to write a local file instead. When a Supabase secret is configured, the stack defines `CrmVaultTask`, run daily at 08:00 UTC on the web image. Its schedule has its own switch, `EnableCrmVaultSchedule` (on by default), because it costs nothing and only reads from Supabase. Its role can only add objects under that vault prefix. Vault files expire after 400 days.

To test a restore without touching live tables, run `npm run crm:restore -- --file <vault.json.gz>` (or `--key <s3 key>` with `SNAPSHOT_BUCKET` set). It loads every table into the separate `crm_restore` schema through [crm-vault-restore.sql](../infra/supabase/crm-vault-restore.sql), then checks row counts against the file and exits non-zero on any mismatch. Run it after the first vault lands in S3 and after any change to the vault format.

For a real restore, read a vault file with `decodeVault` from `src/lib/crm/vault.ts`. It rejects files whose row counts don't match. Load the `public.sera_events` rows, clear `processed_at`, and run `select crm.process_sera_events(5000);` until it returns 0. The mirror rebuilds from the raw events alone. Notes, tags, segments and the activity log exist only in the Hub, so copy the `crm.hub_*` rows back from the vault (or from `crm_restore.hub_*` after a test restore) as they are; ids are kept. Vault files from before 2026-12-09 (version 1) hold no Hub rows.

## Cutover and rollback

- Stage sign-in, access controls, snapshot reads, one scheduled refresh per report, and version restore before moving production traffic. Capture the origin DNS and its TTL before changes.
- Provision a separate production stack with `EnvironmentName=production`. Seed and compare the reports and run the same verification on its AWS endpoint before cutover. Keep the prior endpoint and original snapshots available until AWS checks pass.
- For a bad release on AWS, redeploy the preceding image digest. For an initial cutover rollback, restore the prior DNS target and pause the AWS schedules. A bad snapshot can be rolled back independently by version.
- Check ECS service events and CloudWatch logs if the health task fails. Check the exact build and ECS `HUB_ORIGIN` values and Cognito callback if a same-origin login fails. Check snapshot paths, environment and role permissions when report panels cannot load a snapshot.

## Cook County property catalog

The Cook County search within Properties uses a read-only catalog bundled in the app image. It joins the county’s public parcel universe, situs addresses, and residential improvement data by PIN. The existing ARR service-area search uses its Supabase index.

Run `collect-cook-county-data.py` in a new staging directory. Then run `python3 scripts/build-cook-county-catalog.py <staging-directory> src/data/geography/cook-county.sqlite` from the checkout. The default release minimum is 500,000 distinct parcels with a property address and ZIP. Review the resulting counts for eligible parcels, searchable parcels, exclusions and ZIPs. Keep the generated database out of Git. Build the image from a context containing the validated file and verify count, PIN, address and ZIP searches after rollout.

Restore the validated database into the build context before every Docker release. The Dockerfile checks the file against `COOK_COUNTY_CATALOG_SHA256` and the deployed health endpoint tests availability at the absolute catalog path. For the 2026 release, restore the file from the pinned Cook County image or from a verified local export before building. The pinned source and expected SHA-256 are `sha256:e66d5423bed20509f3d554da3274026ca3e1557d4908a2cd5c8b2ab4bc3691bb` in `arr-hub-images` and `3bf671d3d6e3e58b5ee032216b7c683fafa85fe65efaa8ce82add0a8e92d3ebd` for `/app/src/data/geography/cook-county.sqlite`.

The DuPage and Will County property tabs query each county’s existing ARR service-area property index.

## ARR Hub lead delivery and GA4 reporting

Supply `Ga4LeadMeasurementId` and the raw Measurement Protocol secret through `Ga4LeadApiSecretArn`. ECS injects the secret into the web container. This outbound credential is separate from the read-only GA4 reporting identity.

Record website enquiries with the Website contact form source and include the Webflow submission ID when available. Saving a website submission with the same ID reuses the existing record. A Hub entry with a matching name and email or phone reuses a recorded website lead. Confirm the original source for leads that have yet to be recorded in the Hub.

Health traffic starts each web task’s 30-second recovery loop. It recovers pending leads and expired reservations from `LeadDeliveryIndex`. Delivery status `attempting` or `uncertain` means GA4 may already have received the event. Reconcile these outcomes in GA4 before considering a manual resend. An accepted HTTP response alone cannot confirm ingestion.

Traffic reads `<environment>/analytics/snapshot.json` from the private report bucket. Enable `EnableGa4Schedule` with the property and stream IDs and a read-only Google service account federated to the dedicated environment collector role. Use workload identity pool `arr-hub-<environment>-ga4` and provider `aws-<environment>-ecs`. Restrict the Google provider to that collector role and give its service account Viewer access to the GA4 property. Set `Ga4ImageUri` to update the collector independently of Cloudflare and Search Console jobs. Run the collector once and check the report window, sessions, and website lead count before depending on the schedule. Hub lead events are excluded from the website lead count by the public website hostname filter.
