-- Membership retention input for /clients/members. Re-appliable. Apply after crm-clients-api.sql.
-- Returns every Sera membership with the member's last completed visit, plus the membership events, as the
-- MembershipInput shape in src/domain/clients.ts. The lists and monthly counts are computed in
-- src/lib/crm/members.ts so mock and live share one definition. Ids, dates and amounts only: no contact fields.
-- SECURITY DEFINER, read-only toward Sera, executable only by service_role.

create or replace function public.hub_clients_memberships() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'customerId', m.customer_id, 'membershipId', m.membership_id, 'status', m.status,
        'planId', m.membership_plan_id, 'price', m.price, 'startsAt', m.starts_at,
        'createdAt', (r.attrs ->> 'created_at')::timestamptz, 'renewsAt', m.renews_at, 'endsAt', m.ends_at,
        'expiredAt', m.expired_at, 'lastServiceAt', s.last_service_at
      ) order by m.customer_id, m.membership_id)
      from crm.memberships m
      join crm.sera_records r on r.kind = 'membership' and r.id = m.membership_id
      left join crm.client_summary s on s.id = m.customer_id
      where m.customer_id is not null
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('type', e.event_type, 'at', e.occurred_at) order by e.occurred_at)
      from public.sera_events e
      where e.event_type in ('membership.created', 'membership.renewed', 'membership.expired')
    ), '[]'::jsonb),
    'since', (select min(occurred_at) from public.sera_events),
    'asOf', (select max(occurred_at) from public.sera_events)
  )
$$;

revoke all on function public.hub_clients_memberships() from public, anon, authenticated;
grant execute on function public.hub_clients_memberships() to service_role;
