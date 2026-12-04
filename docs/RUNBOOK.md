# Runbook

Nothing here has run against a live Supabase or AWS environment yet. Check each step the first time.

The Hub runs on AWS (region `us-east-2`), built and deployed by SST (`sst.config.ts`): a container on ECS Fargate
behind an HTTPS load balancer, plus a private S3 bucket for the SEO and Traffic snapshots. Supabase stays where it is.
Each stage (`staging`, `production`) is a separate copy. Per-stage settings live in `deploy.json`.

## First deploy
1. **Repository:** make it private first.
2. **Supabase** (one project per environment): turn off public sign-up, use asymmetric JWT signing keys (legacy HS256 tokens are refused), and keep the access-token lifetime short. A removed user keeps access until their current token expires.
3. **Certificate:** in AWS Certificate Manager, in `us-east-2` (the load balancer's region), request a certificate for the Hub hostname and validate it by DNS.
4. **deploy.json:** for the stage, set `domain` (the hostname), `cert` (the certificate ARN) and the Supabase URL and publishable key. Replace every `REPLACE_ME`. The publishable key is safe there; a `sb_secret_` key never is.
5. **GitHub → AWS (OIDC, no stored keys):**
   1. In IAM, add an OpenID Connect identity provider: URL `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.
   2. Create a deploy role per stage. Its trust policy allows `sts:AssumeRoleWithWebIdentity` from that provider only when `token.actions.githubusercontent.com:aud` is `sts.amazonaws.com` and `token.actions.githubusercontent.com:sub` is `repo:alwaysreadyrepair/ARR_INTELLIGENCE_HUB:environment:staging` (or `:production`). SST creates VPCs, ECS, ECR, load balancers, IAM roles, S3 and SSM parameters, so the role needs broad rights: simplest is a dedicated AWS account for the Hub with `AdministratorAccess` on this role, narrowed later.
   3. In GitHub, create `staging` and `production` environments. In each, set the variable `AWS_DEPLOY_ROLE_ARN`. Add required reviewers to `production`.
   4. Set the repository variable `DEPLOY_ENABLED` = `true`. Every merge to `main` then deploys staging (`.github/workflows/deploy.yml`); production is a manual run of that workflow.
6. **Deploy** (from GitHub as above, or by hand with AWS credentials and Docker): `npm run deploy -- staging --dry-run` shows the changes, `npm run deploy -- staging` deploys. It refuses to run with gaps in `deploy.json` and runs tests, types and build first. Note the two outputs: `url` (the load balancer) and `snapshotBucket`.
7. **DNS:** keep the hostname on Cloudflare as a **proxied** CNAME to the load balancer address, with SSL mode Full (strict). That keeps Cloudflare Access (put the hostname behind it before sharing the URL), Always Use HTTPS and a rate-limit rule on `/auth/sign-in` (unlimited attempts there use up the shared Supabase limit). Keep Supabase's default refresh-token reuse interval.
8. **Signed out, confirm:** `/`, `/seo` and `/properties` redirect or refuse, and `/api/health` answers `{"ok":true}`.
9. Repeat for production.

## Users
Add a user in Supabase (Authentication, Users), then run this in its SQL editor. Roles: `viewer`, `analyst`, `operator`, `admin`. All four currently see the same read-only pages.

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"hub_role":"viewer"}'::jsonb
where email = 'person@example.com';
```

- **Change a role:** run it again; it applies at the next token refresh or sign-in.
- **Remove:** delete the user, which ends their refresh; also remove them from Cloudflare Access for an immediate cut-off.
- **Reset a password:** an admin sets it in Supabase. The Hub has no self-service reset.

## Refreshing data
By hand: `npm run snapshot -- pull seo production`, `npm run seo:refresh -- --max-usd=5`, `npm run snapshot -- push seo production`. Same for `traffic` with `traffic:refresh`. Push refuses if live changed since your pull, and first copies live to a dated backup key (kept 90 days). The bucket comes from `SNAPSHOT_BUCKET_STAGING` / `SNAPSHOT_BUCKET_PRODUCTION` in `.env` (the deploy's `snapshotBucket` output). For the very first run add `--first-run` to both snapshot commands; it stops if the key already exists or can't be read.

On a schedule, create a GitHub `production` environment with:

| Kind | Name |
|---|---|
| Secret | `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`, `CLOUDFLARE_ANALYTICS_TOKEN` (read-only, for the website's traffic) |
| Optional secret | `GSC_SERVICE_ACCOUNT`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` |
| Variable | `SEO_MAX_USD` (unset means 0, so a paid run refuses to start) |
| Variable | `SNAPSHOT_BUCKET` (production's `snapshotBucket` output) |
| Variable | `AWS_SNAPSHOT_ROLE_ARN`: a role trusted like the deploy role above (production environment), allowed only `s3:GetObject` and `s3:PutObject` on `arn:aws:s3:::<bucket>/*` and `s3:ListBucket` on `arn:aws:s3:::<bucket>` (without it a missing snapshot reads as access denied) |
| Repository variable | `REFRESH_ENABLED` = `true` turns both schedules on |

`--max-usd` checks the estimate before starting. It is not a hard cap: also set spending limits at each provider. Direct OpenAI and Anthropic calls are billed separately.

## When something breaks
| Symptom | Do |
|---|---|
| "Sign-in is not configured" | `SUPABASE_URL` or the publishable key is missing or malformed |
| "Sign-in is temporarily unavailable" | Supabase status; signing keys endpoint. Also shown when Supabase rate-limits |
| Everyone returns to sign-in | Project uses HS256 tokens, or `SUPABASE_URL` is another project's |
| "Your account has no Hub access" | Set `hub_role` (above) |
| Panel says no snapshot | Run the refresh, then push |
| Refresh job failed | Read the log. A failed step keeps its previous data. Don't blindly rerun a paid step |
| Pull failed | Fix access. Don't use `--first-run`: it discards history |
| Bad deploy | Revert the commit and redeploy (`npm run deploy -- production`), or in the ECS console update the service to the previous task definition revision |
| Bad snapshot | Copy a good `.seo/history/<date>.json` to `.seo/snapshot.json`, then push with `--rollback` |
| Key leaked | Revoke at the provider, replace the secret, rerun |

Monitor `/api/health` from any uptime service. GitHub emails on a failed scheduled job.
