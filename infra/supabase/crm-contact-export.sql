-- Sera's CustomerContactReport export, loaded by scripts/crm-load-contacts.ts. Re-appliable.
-- Apply after crm-sera-mirror.sql and before crm-clients-analytics.sql.
--
-- The export has one row per customer location, so a customer with several addresses has several rows. Rows are
-- keyed by (sera_customer_id, location_index), where location_index is the location's position within that customer
-- in the export. Names, emails and phones live only here; only service_role can read the table.
--
-- A load stages every row first, then crm_contacts_publish swaps the whole export in one transaction: a failed or
-- partial load never leaves the live table half-replaced.

create table if not exists public.sera_customers (
  sera_customer_id      bigint not null,
  location_index        integer not null default 0 check (location_index >= 0),
  sera_public_id        text,
  status                text,
  name                  text,
  email                 text,
  phone                 text,
  tags                  text,
  location_name         text,
  street                text,
  unit                  text,
  city                  text,
  state                 text default 'IL',
  zip                   text,
  member_status         text,
  is_billing_address    boolean,
  accounting_key        text,
  invoice_count         integer check (invoice_count is null or invoice_count >= 0),
  last_invoice_date     date,
  total_invoiced        numeric,
  customer_created_date date,
  source_file           text,
  imported_at           timestamptz not null default now()
);

-- Older copies were keyed by the customer alone; move them to one row per location.
alter table public.sera_customers add column if not exists location_index integer not null default 0;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.sera_customers'::regclass and conname = 'sera_customers_location_index_check') then
    alter table public.sera_customers add constraint sera_customers_location_index_check check (location_index >= 0);
  end if;
  if exists (select 1 from pg_constraint c where c.conrelid = 'public.sera_customers'::regclass and c.contype = 'p'
             and array_length(c.conkey, 1) = 1) then
    alter table public.sera_customers drop constraint sera_customers_pkey;
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.sera_customers'::regclass and contype = 'p') then
    alter table public.sera_customers add constraint sera_customers_pkey primary key (sera_customer_id, location_index);
  end if;
end $$;
create index if not exists sera_customers_zip_idx on public.sera_customers (zip);
create index if not exists sera_customers_phone_idx on public.sera_customers (phone);
create index if not exists sera_customers_member_idx on public.sera_customers (member_status);
create index if not exists sera_customers_last_invoice_idx on public.sera_customers (last_invoice_date desc);
create index if not exists sera_customers_public_id_idx on public.sera_customers (sera_public_id);
alter table public.sera_customers enable row level security;
revoke all on public.sera_customers from public, anon, authenticated;
grant select, insert, update, delete on public.sera_customers to service_role;

-- Staging for one load. Same shape as the live table.
create table if not exists crm.contact_export_stage (like public.sera_customers including defaults including constraints);
alter table crm.contact_export_stage enable row level security;
revoke all on crm.contact_export_stage from public, anon, authenticated;

-- Start a load: empty the stage.
create or replace function public.crm_contacts_stage_reset() returns void
language sql security definer set search_path = '' as $$
  delete from crm.contact_export_stage where true;
$$;

-- Add one batch of parsed rows (a JSON array of objects with the table's column names) to the stage.
create or replace function public.crm_contacts_stage(p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Contact rows must be a JSON array.'; end if;
  insert into crm.contact_export_stage
  select * from jsonb_populate_recordset(null::crm.contact_export_stage, p_rows);
  get diagnostics n = row_count;
  return n;
end $$;

-- Replace the live export with the stage, in one transaction, only when the stage holds exactly p_expected rows
-- from p_source. Matching addresses to county homes is too slow for an API call, so it runs separately: the
-- crm-match-export-locations job at 09:30 UTC, or `select crm.match_export_locations();` to match right away.
create or replace function public.crm_contacts_publish(p_source text, p_expected integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare staged integer;
begin
  select count(*) into staged from crm.contact_export_stage where source_file = p_source;
  if staged <> p_expected or staged <> (select count(*) from crm.contact_export_stage) then
    raise exception 'Stage holds % rows for %, expected %; nothing was replaced.', staged, p_source, p_expected;
  end if;
  delete from public.sera_customers where true;
  insert into public.sera_customers select * from crm.contact_export_stage;
  delete from crm.contact_export_stage where true;
  insert into crm.sync_runs (kind, started_at, finished_at, processed, note)
  values ('export', now(), now(), staged, left('CustomerContactReport ' || p_source, 500));
  return jsonb_build_object('rows', staged,
    'customers', (select count(distinct sera_customer_id) from public.sera_customers));
end $$;

revoke all on function public.crm_contacts_stage_reset() from public, anon, authenticated;
revoke all on function public.crm_contacts_stage(jsonb) from public, anon, authenticated;
revoke all on function public.crm_contacts_publish(text, integer) from public, anon, authenticated;
grant execute on function public.crm_contacts_stage_reset() to service_role;
grant execute on function public.crm_contacts_stage(jsonb) to service_role;
grant execute on function public.crm_contacts_publish(text, integer) to service_role;
