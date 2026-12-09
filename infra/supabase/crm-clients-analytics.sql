-- Client analytics for /clients/analytics, over the crm mirror and the Sera contact export. Re-appliable.
-- Every figure is a count or a sum with its denominator; no scores. Amounts are ARR-internal.
-- All functions are SECURITY DEFINER, read-only toward Sera, and executable only by service_role.

-- Address normalizer, matching the county snapshot's style ("9946 S WESTERN AVE"): upper case, no punctuation,
-- common street words abbreviated, single spaces.
create or replace function crm.normalize_address(p text) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(
      regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9 ]', ' ', 'g'),
      '\mSTREET\M', 'ST', 'g'), '\mAVENUE\M', 'AVE', 'g'), '\mROAD\M', 'RD', 'g'), '\mDRIVE\M', 'DR', 'g'),
      '\mLANE\M', 'LN', 'g'), '\mCOURT\M', 'CT', 'g'), '\mBOULEVARD\M', 'BLVD', 'g'), '\mPLACE\M', 'PL', 'g'),
      '\mPARKWAY\M', 'PKWY', 'g'), '\mCIRCLE\M', 'CIR', 'g'), '\mTERRACE\M', 'TER', 'g'), '\mTRAIL\M', 'TRL', 'g'),
      '\mHIGHWAY\M', 'HWY', 'g'), '\mNORTH\M', 'N', 'g'), '\mSOUTH\M', 'S', 'g'), '\mEAST\M', 'E', 'g'),
      '\mWEST\M', 'W', 'g'),
    '\s+', ' ', 'g')), '')
$$;

-- Service addresses from the Sera contact export, each matched to at most one county property by exact normalized
-- street line and ZIP. County facts stay in the property tables; this row only carries the link.
create table if not exists crm.export_locations (
  sera_customer_id bigint not null,
  zip              text,
  address          text,
  member_status    text,
  property_key     text,
  matched_at       timestamptz not null default now(),
  primary key (sera_customer_id, address)
);
alter table crm.export_locations enable row level security;
revoke all on crm.export_locations from public, anon, authenticated;

create or replace function crm.match_export_locations() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  delete from crm.export_locations where true;
  insert into crm.export_locations (sera_customer_id, zip, address, member_status, property_key)
  with exp as (
    select c.sera_customer_id, left(c.zip, 5) zip, crm.normalize_address(c.street) address, c.member_status, c.is_billing_address
    from public.sera_customers c where crm.normalize_address(c.street) is not null
  ), snap as (
    -- Normalize each county address once, only in ZIPs the export uses.
    select s.property_key, s.address_zip, crm.normalize_address(s.address_line) address
    from public.hub_service_property_snapshot s where s.address_zip in (select zip from exp)
  )
  select distinct on (e.sera_customer_id, e.address) e.sera_customer_id, e.zip, e.address, e.member_status, sp.property_key
  from exp e left join snap sp on sp.address_zip = e.zip and sp.address = e.address
  order by e.sera_customer_id, e.address, e.is_billing_address desc nulls last, sp.property_key;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function crm.match_export_locations() from public, anon, authenticated;

create or replace function public.hub_clients_analytics() returns jsonb
language sql stable security definer set search_path = '' as $$
  with ev as (
    select e.event_type t, (e.occurred_at at time zone 'America/Chicago') local_at, e.data d from public.sera_events e
  ), weeks as (
    select date_trunc('week', local_at)::date wk,
      count(*) filter (where t = 'appointment.completed') visits,
      count(*) filter (where t = 'quote.proposed') quotes_proposed,
      coalesce(sum((d->>'total')::numeric) filter (where t = 'quote.proposed'), 0) quotes_proposed_value,
      count(*) filter (where t = 'quote.accepted') quotes_accepted,
      coalesce(sum((d->>'total')::numeric) filter (where t = 'quote.accepted'), 0) quotes_accepted_value,
      count(*) filter (where t = 'invoice.paid') invoices_paid,
      coalesce(sum((d->>'total')::numeric) filter (where t = 'invoice.paid'), 0) paid_total,
      count(*) filter (where t = 'membership.created') memberships_created,
      count(*) filter (where t = 'membership.renewed') memberships_renewed,
      count(*) filter (where t = 'membership.expired') memberships_expired,
      count(*) filter (where t = 'payment.failed') failed_payments
    from ev group by 1
  ), firsts as (
    select date_trunc('week', c.first_seen_at at time zone 'America/Chicago')::date wk, count(*) n
    from crm.customers c where c.merged_into_customer_id is null group by 1
  ), visit as (
    select a.customer_id, a.job_id, a.completed_at from crm.appointments a where a.status = 'completed' and a.completed_at is not null
  ), first_visit as (
    select distinct on (customer_id) customer_id, job_id, completed_at from visit order by customer_id, completed_at
  ), cohort as (
    select date_trunc('month', f.completed_at at time zone 'America/Chicago')::date mon, f.customer_id,
      (select min(v.completed_at) from visit v where v.customer_id = f.customer_id and v.job_id is distinct from f.job_id and v.completed_at > f.completed_at) back_at,
      f.completed_at
    from first_visit f
  ), as_of as (select max(occurred_at) t from public.sera_events), job_cat as (
    select distinct on (a.job_id) a.job_id, a.service_category_id cat from crm.appointments a
    where a.job_id is not null and a.service_category_id is not null order by a.job_id, a.last_event_at desc
  ), paid as (
    select i.customer_id, i.job_id, i.total, i.membership_id from crm.invoices i where i.status = 'paid'
  ), members as (
    select s.id from crm.client_summary s where s.membership = 'active'
  )
  select jsonb_build_object(
    'since', (select min(occurred_at) from public.sera_events),
    'asOf', (select t from as_of),
    'weeks', coalesce((select jsonb_agg(jsonb_build_object(
        'week', w.wk, 'newClients', coalesce(f.n, 0), 'visits', w.visits,
        'quotesProposed', w.quotes_proposed, 'quotesProposedValue', w.quotes_proposed_value,
        'quotesAccepted', w.quotes_accepted, 'quotesAcceptedValue', w.quotes_accepted_value,
        'invoicesPaid', w.invoices_paid, 'paidTotal', w.paid_total,
        'membershipsCreated', w.memberships_created, 'membershipsRenewed', w.memberships_renewed,
        'membershipsExpired', w.memberships_expired, 'failedPayments', w.failed_payments) order by w.wk)
      from weeks w left join firsts f on f.wk = w.wk), '[]'::jsonb),
    'cohorts', coalesce((select jsonb_agg(jsonb_build_object('month', x.mon, 'clients', x.n, 'returned', x.ret) order by x.mon) from (
        select c.mon, count(*) n, jsonb_build_object(
          'm1',  case when (c.mon + interval '2 months')  <= (select t from as_of) then count(*) filter (where c.back_at <= c.completed_at + interval '1 month') end,
          'm3',  case when (c.mon + interval '4 months')  <= (select t from as_of) then count(*) filter (where c.back_at <= c.completed_at + interval '3 months') end,
          'm6',  case when (c.mon + interval '7 months')  <= (select t from as_of) then count(*) filter (where c.back_at <= c.completed_at + interval '6 months') end,
          'm12', case when (c.mon + interval '13 months') <= (select t from as_of) then count(*) filter (where c.back_at <= c.completed_at + interval '12 months') end,
          'soFar', count(*) filter (where c.back_at is not null)) ret
        from cohort c group by c.mon) x), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', x.cat, 'visits', x.visits, 'clients', x.clients,
        'paidInvoices', x.paid_n, 'paidTotal', x.paid_total) order by x.visits desc) from (
        select jc.cat,
          (select count(*) from crm.appointments a where a.service_category_id = jc.cat and a.status = 'completed') visits,
          (select count(distinct a.customer_id) from crm.appointments a where a.service_category_id = jc.cat and a.status = 'completed') clients,
          count(p.*) paid_n, coalesce(sum(p.total), 0) paid_total
        from job_cat jc left join paid p on p.job_id = jc.job_id
        group by jc.cat) x), '[]'::jsonb),
    'revenue', (select jsonb_build_object(
        'paidTotal', coalesce(sum(p.total), 0), 'paidInvoices', count(*),
        'payingClients', count(distinct p.customer_id),
        'repeatPayingClients', (select count(*) from (select customer_id from paid group by 1 having count(*) >= 2) r),
        'memberClientsPaidTotal', coalesce(sum(p.total) filter (where p.customer_id in (select id from members)), 0),
        'membershipInvoicesPaidTotal', coalesce(sum(p.total) filter (where p.membership_id is not null), 0),
        'membershipInvoicesPaid', count(*) filter (where p.membership_id is not null))
      from paid p),
    'quotes', (select jsonb_build_object(
        'proposed', count(*) filter (where q.proposed_at is not null),
        'proposedValue', coalesce(sum(q.total) filter (where q.proposed_at is not null), 0),
        'accepted', count(*) filter (where q.status = 'accepted'),
        'acceptedValue', coalesce(sum(q.total) filter (where q.status = 'accepted'), 0),
        'medianDaysToAccept', percentile_cont(0.5) within group (order by extract(epoch from q.accepted_at - q.proposed_at) / 86400)
          filter (where q.accepted_at is not null and q.proposed_at is not null))
      from crm.quotes q)
  )
$$;

-- Clients by ZIP from the Sera contact export, against the homes the Hub indexes in each ZIP. Empty until an
-- export is loaded into public.sera_customers and crm.match_export_locations() has run.
create or replace function public.hub_clients_by_zip() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    -- The export's own date (Sera names it CustomerContactReport-YYYY-MM-DD-…), not the day it was loaded.
    'exportAsOf', (select coalesce(substring(max(source_file) from 'CustomerContactReport-(\d{4}-\d{2}-\d{2})'),
        to_char(max(imported_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) from public.sera_customers),
    'locations', (select count(*) from crm.export_locations),
    'matched', (select count(*) from crm.export_locations where property_key is not null),
    'zips', coalesce((select jsonb_agg(jsonb_build_object('zip', z.zip, 'label', cov.name, 'clients', z.clients,
        'members', z.members, 'matchedHomes', z.matched, 'homes', cov.homes_indexed) order by z.clients desc, z.zip) from (
        select l.zip, count(distinct l.sera_customer_id) clients,
          count(distinct l.sera_customer_id) filter (where lower(l.member_status) in ('current', 'active')) members,
          count(distinct l.property_key) matched
        from crm.export_locations l where l.zip ~ '^\d{5}$' group by l.zip) z
      left join public.hub_coverage cov on cov.kind = 'zip' and cov.id = 'zip-' || z.zip), '[]'::jsonb),
    'decades', coalesce((select jsonb_agg(jsonb_build_object('decade', d.decade, 'clients', d.n) order by d.decade) from (
        select (floor(s.year_built / 10) * 10)::int decade, count(distinct l.sera_customer_id) n
        from crm.export_locations l join public.hub_service_property_snapshot s on s.property_key = l.property_key
        where s.year_built is not null group by 1) d), '[]'::jsonb))
$$;

revoke all on function public.hub_clients_analytics() from public, anon, authenticated;
revoke all on function public.hub_clients_by_zip() from public, anon, authenticated;
grant execute on function public.hub_clients_analytics() to service_role;
grant execute on function public.hub_clients_by_zip() to service_role;

-- Re-match daily, after the nightly export lands; a no-op while the export table is empty.
select cron.unschedule(jobid) from cron.job where jobname = 'crm-match-export-locations';
select cron.schedule('crm-match-export-locations', '30 9 * * *', 'select crm.match_export_locations();');
