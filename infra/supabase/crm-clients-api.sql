-- Read API for the Hub's /clients pages, over the crm mirror (infra/supabase/crm-sera-mirror.sql).
-- Apply after crm-hub-layer.sql (search filters by crm.hub_tags).
-- Re-appliable. Every function is SECURITY DEFINER, executable only by service_role (the Hub server),
-- and read-only. Amounts are ARR-internal. Counts cover only what Sera's webhooks have delivered.

create or replace view crm.client_summary with (security_invoker = true) as
select
  c.customer_id                                   as id,
  c.merged_into_customer_id                       as merged_into,
  c.first_seen_at,
  c.last_seen_at,
  coalesce(a.n, 0)                                as addresses,
  coalesce(j.n, 0)                                as jobs,
  coalesce(ap.completed, 0)                       as appointments_completed,
  ap.last_service_at,
  coalesce(q.proposed, 0)                         as quotes_proposed,
  coalesce(q.accepted, 0)                         as quotes_accepted,
  coalesce(q.open_value, 0)                       as open_quote_value,
  coalesce(q.open_count, 0)                       as open_quotes,
  coalesce(i.paid, 0)                             as paid_invoices,
  coalesce(i.paid_total, 0)                       as paid_total,
  coalesce(p.failed, 0)                           as failed_payments,
  case when m.active > 0 then 'active' when m.expired > 0 then 'expired' else 'none' end as membership,
  m.renews_at                                     as membership_renews_at
from crm.customers c
left join lateral (select count(*) n from crm.sera_records r where r.customer_id = c.customer_id and r.kind = 'address') a on true
left join lateral (select count(*) n from crm.sera_records r where r.customer_id = c.customer_id and r.kind = 'job') j on true
left join lateral (
  select count(*) filter (where x.status = 'completed') completed, max(x.completed_at) last_service_at
  from crm.appointments x where x.customer_id = c.customer_id) ap on true
left join lateral (
  select count(*) filter (where x.proposed_at is not null) proposed,
         count(*) filter (where x.status = 'accepted') accepted,
         count(*) filter (where x.status = 'proposed') open_count,
         sum(x.total) filter (where x.status = 'proposed') open_value
  from crm.quotes x where x.customer_id = c.customer_id) q on true
left join lateral (
  select count(*) filter (where x.status = 'paid') paid, sum(x.total) filter (where x.status = 'paid') paid_total
  from crm.invoices x where x.customer_id = c.customer_id) i on true
left join lateral (
  select count(*) filter (where x.status = 'failed') failed from crm.payments x where x.customer_id = c.customer_id) p on true
left join lateral (
  select count(*) filter (where x.status = 'active') active,
         count(*) filter (where x.status = 'expired') expired,
         min(x.renews_at) filter (where x.status = 'active') renews_at
  from crm.memberships x where x.customer_id = c.customer_id) m on true;

create or replace function crm.client_json(s crm.client_summary) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'id', s.id, 'mergedInto', s.merged_into, 'contact', null,
    'firstSeenAt', s.first_seen_at, 'lastSeenAt', s.last_seen_at,
    'addresses', s.addresses, 'jobs', s.jobs,
    'appointmentsCompleted', s.appointments_completed, 'lastServiceAt', s.last_service_at,
    'quotesProposed', s.quotes_proposed, 'quotesAccepted', s.quotes_accepted, 'openQuoteValue', s.open_quote_value,
    'paidInvoices', s.paid_invoices, 'paidTotal', s.paid_total, 'failedPayments', s.failed_payments,
    'membership', s.membership, 'membershipRenewsAt', s.membership_renews_at)
$$;

create or replace function public.hub_clients_overview() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'clients',        count(*) filter (where s.merged_into is null),
    'activeMembers',  count(*) filter (where s.membership = 'active'),
    'expiredMembers', count(*) filter (where s.membership = 'expired'),
    'renewingSoon',   count(*) filter (where s.membership_renews_at between now() and now() + interval '30 days'),
    'openQuotes',     coalesce(sum(s.open_quotes), 0),
    'openQuoteValue', coalesce(sum(s.open_quote_value), 0),
    'paidInvoices',   coalesce(sum(s.paid_invoices), 0),
    'paidTotal',      coalesce(sum(s.paid_total), 0),
    'failedPayments', coalesce(sum(s.failed_payments), 0),
    'served',         count(*) filter (where s.appointments_completed > 0),
    'since',          (select min(e.occurred_at) from public.sera_events e),
    'asOf',           (select max(e.occurred_at) from public.sera_events e))
  from crm.client_summary s
$$;

-- Signature changed (p_tag added); drop the old one so the two can't be confused.
drop function if exists public.hub_clients_search(text, text, text, text, text, int, int);
create or replace function public.hub_clients_search(
  p_q text default null, p_membership text default null, p_flag text default null,
  p_sort text default 'lastSeen', p_dir text default 'desc', p_page int default 1, p_page_size int default 50,
  p_tag text default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_size int := least(greatest(coalesce(p_page_size, 50), 1), 200);
  v_page int := greatest(coalesce(p_page, 1), 1);
  v_desc boolean := coalesce(p_dir, 'desc') <> 'asc';
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
  v_total bigint;
  v_items jsonb;
begin
  if p_membership is not null and p_membership not in ('active', 'expired', 'none') then raise exception 'bad membership'; end if;
  if p_flag is not null and p_flag not in ('openQuote', 'failedPayment', 'renewingSoon') then raise exception 'bad flag'; end if;
  if coalesce(p_sort, 'lastSeen') not in ('lastSeen', 'paid', 'jobs', 'firstSeen') then raise exception 'bad sort'; end if;

  with f as (
    select s.* from crm.client_summary s
    where (v_q is null or s.id ilike '%' || replace(replace(v_q, '%', ''), '_', '\_') || '%')
      and (p_membership is null or s.membership = p_membership)
      and (p_tag is null or exists (select 1 from crm.hub_tags t where t.customer_id = s.id and t.tag = lower(btrim(p_tag))))
      and (p_flag is null
        or (p_flag = 'openQuote' and s.open_quotes > 0)
        or (p_flag = 'failedPayment' and s.failed_payments > 0)
        or (p_flag = 'renewingSoon' and s.membership_renews_at between now() and now() + interval '30 days'))
  ), o as (
    select f.*, row_number() over (order by
      case when not v_desc then case coalesce(p_sort, 'lastSeen')
        when 'paid' then f.paid_total::numeric when 'jobs' then f.jobs::numeric
        when 'firstSeen' then extract(epoch from f.first_seen_at)::numeric else extract(epoch from f.last_seen_at)::numeric end end asc,
      case when v_desc then case coalesce(p_sort, 'lastSeen')
        when 'paid' then f.paid_total::numeric when 'jobs' then f.jobs::numeric
        when 'firstSeen' then extract(epoch from f.first_seen_at)::numeric else extract(epoch from f.last_seen_at)::numeric end end desc,
      f.id) rn
    from f
  )
  select (select count(*) from f),
         coalesce(jsonb_agg(crm.client_json(row(o.id, o.merged_into, o.first_seen_at, o.last_seen_at, o.addresses, o.jobs,
           o.appointments_completed, o.last_service_at, o.quotes_proposed, o.quotes_accepted, o.open_quote_value, o.open_quotes,
           o.paid_invoices, o.paid_total, o.failed_payments, o.membership, o.membership_renews_at)::crm.client_summary) order by o.rn), '[]'::jsonb)
    into v_total, v_items
  from o where o.rn > (v_page - 1) * v_size and o.rn <= v_page * v_size;

  return jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end $$;

create or replace function public.hub_client_detail(p_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'summary', crm.client_json(s),
    'addressIds', coalesce((select jsonb_agg(r.id order by r.first_event_at) from crm.sera_records r
                            where r.customer_id = s.id and r.kind = 'address'), '[]'::jsonb),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('id', m.membership_id, 'status', m.status, 'price', m.price,
                              'startsAt', m.starts_at, 'renewsAt', m.renews_at, 'endsAt', m.ends_at, 'expiredAt', m.expired_at)
                              order by m.starts_at desc nulls last) from crm.memberships m where m.customer_id = s.id), '[]'::jsonb),
    'appointments', coalesce((select jsonb_agg(jsonb_build_object('id', a.appointment_id, 'jobId', a.job_id, 'status', a.status,
                              'category', a.service_category_id, 'windowStart', a.arrival_window_start, 'completedAt', a.completed_at, 'cancelledAt', a.cancelled_at,
                              'technicians', coalesce(cardinality(a.technician_ids), 0))
                              order by a.arrival_window_start desc nulls last) from crm.appointments a where a.customer_id = s.id), '[]'::jsonb),
    'quotes', coalesce((select jsonb_agg(jsonb_build_object('id', q.quote_id, 'jobId', q.job_id, 'status', q.status, 'total', q.total,
                         'proposedAt', q.proposed_at, 'acceptedAt', q.accepted_at)
                         order by q.last_event_at desc) from crm.quotes q where q.customer_id = s.id), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.invoice_id, 'jobId', i.job_id, 'status', i.status, 'total', i.total,
                           'paidAt', i.paid_at, 'membershipId', i.membership_id, 'lastPaymentFailedAt', i.last_payment_failed_at)
                           order by i.last_event_at desc) from crm.invoices i where i.customer_id = s.id), '[]'::jsonb),
    'timeline', coalesce((select jsonb_agg(t.j order by t.at desc) from (
        select e.occurred_at at, jsonb_build_object(
          'at', e.occurred_at, 'type', e.event_type, 'actor', e.actor->>'type', 'via', e.interface,
          'jobId', e.data->>'job_id',
          'amount', coalesce(e.data->>'total', e.data->>'amount', e.data->>'price')::numeric,
          'detail', coalesce(e.data->>'cancellation_reason_code', e.data->>'accepted_with', e.data->>'merged_into_customer_id')) j
        from public.sera_events e where e.data->>'customer_id' = s.id
        order by e.occurred_at desc limit 500) t), '[]'::jsonb))
  from crm.client_summary s where s.id = p_id
$$;

revoke all on function crm.client_json(crm.client_summary) from public, anon, authenticated;
revoke all on function public.hub_clients_overview() from public, anon, authenticated;
revoke all on function public.hub_clients_search(text, text, text, text, text, int, int, text) from public, anon, authenticated;
revoke all on function public.hub_client_detail(text) from public, anon, authenticated;
grant execute on function public.hub_clients_overview() to service_role;
grant execute on function public.hub_clients_search(text, text, text, text, text, int, int, text) to service_role;
grant execute on function public.hub_client_detail(text) to service_role;
revoke all on crm.client_summary from public, anon, authenticated;
