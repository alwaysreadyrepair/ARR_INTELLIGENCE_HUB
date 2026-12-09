-- Restore target for the client vault (scripts/crm-restore.ts). Re-appliable.
--
-- A restore never writes over the live tables. It loads a vault file into the private crm_restore schema, where the
-- rows can be checked and, if needed, copied back by hand. Only service_role can call these functions.

create schema if not exists crm_restore;
revoke all on schema crm_restore from public, anon, authenticated;
grant usage on schema crm_restore to service_role;

-- Empty the restore tables, rebuilt from the live definitions so a schema change upstream is picked up.
create or replace function public.crm_vault_restore_reset() returns void
language plpgsql security definer set search_path = '' as $$
begin
  drop table if exists crm_restore.sera_records, crm_restore.sera_events, crm_restore.sera_customers,
    crm_restore.hub_notes, crm_restore.hub_tags, crm_restore.hub_segments, crm_restore.hub_activity;
  create table crm_restore.sera_records (like crm.sera_records including defaults including constraints including indexes);
  create table crm_restore.sera_events (like public.sera_events including defaults including constraints including indexes);
  create table crm_restore.sera_customers (like public.sera_customers including defaults including constraints including indexes);
  -- Hub tables keep their constraints but not their defaults, so restored ids never draw on the live sequences.
  create table crm_restore.hub_notes (like crm.hub_notes including constraints including indexes);
  create table crm_restore.hub_tags (like crm.hub_tags including constraints including indexes);
  create table crm_restore.hub_segments (like crm.hub_segments including constraints including indexes);
  create table crm_restore.hub_activity (like crm.hub_activity including constraints including indexes);
  alter table crm_restore.sera_records enable row level security;
  alter table crm_restore.sera_events enable row level security;
  alter table crm_restore.sera_customers enable row level security;
  alter table crm_restore.hub_notes enable row level security;
  alter table crm_restore.hub_tags enable row level security;
  alter table crm_restore.hub_segments enable row level security;
  alter table crm_restore.hub_activity enable row level security;
end $$;

-- Load one batch of vault rows (a JSON array of row objects) into the matching restore table.
create or replace function public.crm_vault_restore(p_table text, p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Restore rows must be a JSON array.'; end if;
  case p_table
    when 'crm.sera_records' then
      insert into crm_restore.sera_records select * from jsonb_populate_recordset(null::crm_restore.sera_records, p_rows);
    when 'public.sera_events' then
      insert into crm_restore.sera_events select * from jsonb_populate_recordset(null::crm_restore.sera_events, p_rows);
    when 'public.sera_customers' then
      insert into crm_restore.sera_customers select * from jsonb_populate_recordset(null::crm_restore.sera_customers, p_rows);
    when 'crm.hub_notes' then
      insert into crm_restore.hub_notes select * from jsonb_populate_recordset(null::crm_restore.hub_notes, p_rows);
    when 'crm.hub_tags' then
      insert into crm_restore.hub_tags select * from jsonb_populate_recordset(null::crm_restore.hub_tags, p_rows);
    when 'crm.hub_segments' then
      insert into crm_restore.hub_segments select * from jsonb_populate_recordset(null::crm_restore.hub_segments, p_rows);
    when 'crm.hub_activity' then
      insert into crm_restore.hub_activity select * from jsonb_populate_recordset(null::crm_restore.hub_activity, p_rows);
    else raise exception 'Not a vault table: %', p_table;
  end case;
  get diagnostics n = row_count;
  return n;
end $$;

-- Row counts in the restore tables, and a content hash per table. The same hash over the live table tells whether
-- a restore taken in the same moment is identical.
create or replace function public.crm_vault_restore_check() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return jsonb_build_object(
    'crm.sera_records', jsonb_build_object('rows', (select count(*) from crm_restore.sera_records),
      'md5', (select md5(coalesce(string_agg(to_jsonb(t)::text, '' order by t.kind, t.id), '')) from crm_restore.sera_records t)),
    'public.sera_events', jsonb_build_object('rows', (select count(*) from crm_restore.sera_events),
      'md5', (select md5(coalesce(string_agg(to_jsonb(t)::text, '' order by t.webhook_id), '')) from crm_restore.sera_events t)),
    'public.sera_customers', jsonb_build_object('rows', (select count(*) from crm_restore.sera_customers),
      'md5', (select md5(coalesce(string_agg(to_jsonb(t)::text, '' order by t.sera_customer_id, t.location_index), '')) from crm_restore.sera_customers t)),
    'crm.hub_notes', jsonb_build_object('rows', (select count(*) from crm_restore.hub_notes),
      'md5', (select md5(coalesce(string_agg(to_jsonb(t)::text, '' order by t.id), '')) from crm_restore.hub_notes t)),
    'crm.hub_tags', jsonb_build_object('rows', (select count(*) from crm_restore.hub_tags),
      'md5', (select md5(coalesce(string_agg(to_jsonb(t)::text, '' order by t.customer_id, t.tag), '')) from crm_restore.hub_tags t)),
    'crm.hub_segments', jsonb_build_object('rows', (select count(*) from crm_restore.hub_segments),
      'md5', (select md5(coalesce(string_agg(to_jsonb(t)::text, '' order by t.id), '')) from crm_restore.hub_segments t)),
    'crm.hub_activity', jsonb_build_object('rows', (select count(*) from crm_restore.hub_activity),
      'md5', (select md5(coalesce(string_agg(to_jsonb(t)::text, '' order by t.id), '')) from crm_restore.hub_activity t)));
end $$;

revoke all on function public.crm_vault_restore_reset() from public, anon, authenticated;
revoke all on function public.crm_vault_restore(text, jsonb) from public, anon, authenticated;
revoke all on function public.crm_vault_restore_check() from public, anon, authenticated;
grant execute on function public.crm_vault_restore_reset() to service_role;
grant execute on function public.crm_vault_restore(text, jsonb) to service_role;
grant execute on function public.crm_vault_restore_check() to service_role;
