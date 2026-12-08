-- The Hub's own layer on top of the Sera mirror: notes, tags, saved segments and work lists. Re-appliable.
--
-- Sera is never written to. These tables belong to the Hub, record who did what and when, and are reachable only
-- through the SECURITY DEFINER functions below, which only service_role (the Hub server) may call. The Hub checks
-- the signed-in user's role before calling a write function.

create table if not exists crm.hub_notes (
  id          bigserial primary key,
  customer_id text not null check (customer_id ~ '^cust_[A-Za-z0-9]{8,40}$'),
  body        text not null check (char_length(btrim(body)) between 1 and 4000),
  author_id   text not null,
  author      text not null,
  created_at  timestamptz not null default now()
);
create index if not exists hub_notes_customer_idx on crm.hub_notes (customer_id, created_at desc);

create table if not exists crm.hub_tags (
  customer_id text not null check (customer_id ~ '^cust_[A-Za-z0-9]{8,40}$'),
  tag         text not null check (tag ~ '^[a-z0-9][a-z0-9 -]{0,31}$'),
  author_id   text not null,
  author      text not null,
  created_at  timestamptz not null default now(),
  primary key (customer_id, tag)
);
create index if not exists hub_tags_tag_idx on crm.hub_tags (tag);

create table if not exists crm.hub_segments (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  criteria    jsonb not null check (jsonb_typeof(criteria) = 'object'),
  author_id   text not null,
  author      text not null,
  created_at  timestamptz not null default now()
);
create unique index if not exists hub_segments_name_idx on crm.hub_segments (lower(btrim(name)));

-- Append-only record of every change made through the Hub layer.
create table if not exists crm.hub_activity (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  author_id   text not null,
  author      text not null,
  action      text not null check (action in ('note.added', 'tag.added', 'tag.removed', 'segment.saved', 'segment.deleted')),
  customer_id text,
  detail      text
);

alter table crm.hub_notes enable row level security;
alter table crm.hub_tags enable row level security;
alter table crm.hub_segments enable row level security;
alter table crm.hub_activity enable row level security;
revoke all on crm.hub_notes, crm.hub_tags, crm.hub_segments, crm.hub_activity from public, anon, authenticated;

create or replace function public.hub_client_layer(p_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id::text, 'body', n.body, 'author', n.author, 'at', n.created_at)
      order by n.created_at desc) from crm.hub_notes n where n.customer_id = p_id), '[]'::jsonb),
    'tags', coalesce((select jsonb_agg(jsonb_build_object('tag', t.tag, 'author', t.author, 'at', t.created_at) order by t.tag)
      from crm.hub_tags t where t.customer_id = p_id), '[]'::jsonb))
$$;

create or replace function public.hub_add_client_note(p_id text, p_body text, p_author_id text, p_author text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n crm.hub_notes;
begin
  insert into crm.hub_notes (customer_id, body, author_id, author) values (p_id, btrim(p_body), p_author_id, p_author) returning * into n;
  insert into crm.hub_activity (author_id, author, action, customer_id, detail) values (p_author_id, p_author, 'note.added', p_id, n.id::text);
  return jsonb_build_object('id', n.id::text, 'body', n.body, 'author', n.author, 'at', n.created_at);
end $$;

create or replace function public.hub_set_client_tag(p_id text, p_tag text, p_on boolean, p_author_id text, p_author text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tag text := lower(btrim(p_tag)); changed integer;
begin
  if p_on then
    insert into crm.hub_tags (customer_id, tag, author_id, author) values (p_id, v_tag, p_author_id, p_author) on conflict do nothing;
  else
    delete from crm.hub_tags where customer_id = p_id and tag = v_tag;
  end if;
  get diagnostics changed = row_count;
  if changed > 0 then
    insert into crm.hub_activity (author_id, author, action, customer_id, detail)
    values (p_author_id, p_author, case when p_on then 'tag.added' else 'tag.removed' end, p_id, v_tag);
  end if;
end $$;

create or replace function public.hub_client_tag_counts() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('tag', x.tag, 'clients', x.n) order by x.n desc, x.tag), '[]'::jsonb)
  from (select t.tag, count(*) n from crm.hub_tags t group by t.tag) x
$$;

create or replace function public.hub_segments() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'criteria', s.criteria, 'author', s.author, 'createdAt', s.created_at)
    order by lower(s.name)), '[]'::jsonb) from crm.hub_segments s
$$;

create or replace function public.hub_save_segment(p_name text, p_criteria jsonb, p_author_id text, p_author text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s crm.hub_segments;
begin
  insert into crm.hub_segments (name, criteria, author_id, author) values (btrim(p_name), p_criteria, p_author_id, p_author) returning * into s;
  insert into crm.hub_activity (author_id, author, action, detail) values (p_author_id, p_author, 'segment.saved', s.id::text || ' ' || s.name);
  return jsonb_build_object('id', s.id, 'name', s.name, 'criteria', s.criteria, 'author', s.author, 'createdAt', s.created_at);
end $$;

create or replace function public.hub_delete_segment(p_id uuid, p_author_id text, p_author text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  delete from crm.hub_segments where id = p_id returning name into v_name;
  if v_name is null then return false; end if;
  insert into crm.hub_activity (author_id, author, action, detail) values (p_author_id, p_author, 'segment.deleted', p_id::text || ' ' || v_name);
  return true;
end $$;

-- Work lists: records that need someone to act in Sera. Each row names the client and the record to open there.
create or replace function public.hub_clients_worklist(p_kind text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare out jsonb;
begin
  case p_kind
    when 'renewing' then
      select coalesce(jsonb_agg(jsonb_build_object('customerId', m.customer_id, 'itemId', m.membership_id, 'at', m.renews_at,
        'amount', m.price, 'detail', null) order by m.renews_at), '[]'::jsonb) into out
      from crm.memberships m where m.status = 'active' and m.renews_at between now() and now() + interval '30 days';
    when 'failedPayment' then
      select coalesce(jsonb_agg(jsonb_build_object('customerId', i.customer_id, 'itemId', i.invoice_id, 'at', i.last_payment_failed_at,
        'amount', i.total, 'detail', null) order by i.last_payment_failed_at desc), '[]'::jsonb) into out
      from crm.invoices i where i.last_payment_failed_at is not null and i.status is distinct from 'paid';
    when 'staleQuote' then
      select coalesce(jsonb_agg(jsonb_build_object('customerId', q.customer_id, 'itemId', q.quote_id, 'at', q.proposed_at,
        'amount', q.total, 'detail', q.job_id) order by q.proposed_at), '[]'::jsonb) into out
      from crm.quotes q where q.status = 'proposed' and q.proposed_at < now() - interval '14 days';
    when 'membersNoVisit' then
      select coalesce(jsonb_agg(jsonb_build_object('customerId', s.id, 'itemId', s.id, 'at', s.last_service_at,
        'amount', null, 'detail', null) order by s.last_service_at nulls first, s.id), '[]'::jsonb) into out
      from crm.client_summary s
      where s.membership = 'active' and (s.last_service_at is null or s.last_service_at < now() - interval '12 months');
    else raise exception 'Unknown work list: %', p_kind;
  end case;
  return out;
end $$;

revoke all on function public.hub_client_layer(text) from public, anon, authenticated;
revoke all on function public.hub_add_client_note(text, text, text, text) from public, anon, authenticated;
revoke all on function public.hub_set_client_tag(text, text, boolean, text, text) from public, anon, authenticated;
revoke all on function public.hub_client_tag_counts() from public, anon, authenticated;
revoke all on function public.hub_segments() from public, anon, authenticated;
revoke all on function public.hub_save_segment(text, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.hub_delete_segment(uuid, text, text) from public, anon, authenticated;
revoke all on function public.hub_clients_worklist(text) from public, anon, authenticated;
grant execute on function public.hub_client_layer(text) to service_role;
grant execute on function public.hub_add_client_note(text, text, text, text) to service_role;
grant execute on function public.hub_set_client_tag(text, text, boolean, text, text) to service_role;
grant execute on function public.hub_client_tag_counts() to service_role;
grant execute on function public.hub_segments() to service_role;
grant execute on function public.hub_save_segment(text, jsonb, text, text) to service_role;
grant execute on function public.hub_delete_segment(uuid, text, text) to service_role;
grant execute on function public.hub_clients_worklist(text) to service_role;
