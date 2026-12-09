-- ARR client mirror, phase 1: a private copy of Sera built from the webhook deliveries already stored in
-- public.sera_events (written by the `sera-webhook` edge function). Sera stays the system of record; nothing here
-- writes back to it. See docs/superpowers/plans/2026-12-07-clients-crm.md.
--
-- Shape: one row per Sera record (kind + Sera id) in crm.sera_records. Each event merges its fields into `attrs`;
-- a newer event's value wins and an older event only fills gaps, so deliveries can arrive in any order and be
-- replayed safely. Typed views per kind sit on top for the Hub to read.
--
-- Re-appliable: safe to run again. Apply with the Supabase SQL editor or MCP as the postgres role.

BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE SCHEMA IF NOT EXISTS crm;
REVOKE ALL ON SCHEMA crm FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA crm TO service_role;

CREATE TABLE IF NOT EXISTS crm.sera_records (
  kind text NOT NULL CHECK (kind IN ('customer', 'address', 'job', 'appointment', 'quote', 'invoice', 'payment', 'membership')),
  id text NOT NULL,
  customer_id text,
  job_id text,
  address_id text,
  attrs jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_event_at timestamptz NOT NULL,
  last_event_at timestamptz NOT NULL,
  event_count integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, id)
);
COMMENT ON TABLE crm.sera_records IS 'Private mirror of Sera records seen in webhook deliveries. One row per kind + Sera id. attrs holds the latest value of every field any event carried. Sera is the source of truth.';
CREATE INDEX IF NOT EXISTS sera_records_customer_idx ON crm.sera_records (customer_id, kind);
ALTER TABLE crm.sera_records ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS crm.sync_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('webhook', 'api', 'export', 'vault')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  processed integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  note text
);
COMMENT ON TABLE crm.sync_runs IS 'One row per mirror run that did work: webhook processing, API pull, export load or vault dump.';
ALTER TABLE crm.sync_runs ENABLE ROW LEVEL SECURITY;

-- Customer timelines read sera_events by customer.
CREATE INDEX IF NOT EXISTS sera_events_customer_idx ON public.sera_events ((data ->> 'customer_id'), occurred_at);
CREATE INDEX IF NOT EXISTS sera_events_unprocessed_idx ON public.sera_events (occurred_at) WHERE processed_at IS NULL;

-- Merge one record. Newer event wins per field; an older event only fills fields the record doesn't have yet.
CREATE OR REPLACE FUNCTION crm.merge_record(
  p_kind text, p_id text, p_at timestamptz, p_attrs jsonb,
  p_customer text DEFAULT NULL, p_job text DEFAULT NULL, p_address text DEFAULT NULL
) RETURNS void
LANGUAGE sql
SET search_path TO ''
AS $$
  INSERT INTO crm.sera_records AS r (kind, id, customer_id, job_id, address_id, attrs, first_event_at, last_event_at)
  VALUES (p_kind, p_id, p_customer, p_job, p_address, jsonb_strip_nulls(coalesce(p_attrs, '{}'::jsonb)), p_at, p_at)
  ON CONFLICT (kind, id) DO UPDATE SET
    attrs = CASE WHEN excluded.last_event_at >= r.last_event_at THEN r.attrs || excluded.attrs ELSE excluded.attrs || r.attrs END,
    customer_id = coalesce(r.customer_id, excluded.customer_id),
    job_id = coalesce(r.job_id, excluded.job_id),
    address_id = coalesce(r.address_id, excluded.address_id),
    first_event_at = least(r.first_event_at, excluded.first_event_at),
    last_event_at = greatest(r.last_event_at, excluded.last_event_at),
    event_count = r.event_count + 1,
    updated_at = now();
$$;

-- Turn one delivery into record merges. Unknown event types raise, so they show up as process_error.
CREATE OR REPLACE FUNCTION crm.apply_sera_event(p_type text, p_at timestamptz, d jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  cust text := d ->> 'customer_id';
  job text := d ->> 'job_id';
  addr text := d ->> 'address_id';
  stamp text := to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  a text;
BEGIN
  IF cust IS NOT NULL THEN PERFORM crm.merge_record('customer', cust, p_at, '{}'::jsonb); END IF;
  IF addr IS NOT NULL THEN PERFORM crm.merge_record('address', addr, p_at, '{}'::jsonb, cust); END IF;
  IF job IS NOT NULL THEN PERFORM crm.merge_record('job', job, p_at, '{}'::jsonb, cust, NULL, addr); END IF;

  CASE p_type
    WHEN 'customer.updated' THEN
      PERFORM crm.merge_record('customer', cust, p_at, jsonb_build_object(
        'last_changed_fields', d -> 'changed', 'subject_version', d -> 'subject_version', 'updated_at', stamp));
    WHEN 'customer.merged' THEN
      PERFORM crm.merge_record('customer', cust, p_at, jsonb_build_object(
        'merged_into_customer_id', d -> 'merged_into_customer_id', 'merged_at', d -> 'merged_at'));
      IF d ->> 'merged_into_customer_id' IS NOT NULL THEN
        PERFORM crm.merge_record('customer', d ->> 'merged_into_customer_id', p_at, '{}'::jsonb);
      END IF;
    WHEN 'appointment.trip_started', 'appointment.completed', 'appointment.cancelled', 'appointment.rescheduled' THEN
      PERFORM crm.merge_record('appointment', d ->> 'appointment_id', p_at, jsonb_build_object(
        'status', CASE p_type
          WHEN 'appointment.trip_started' THEN 'en_route' WHEN 'appointment.completed' THEN 'completed'
          WHEN 'appointment.cancelled' THEN 'cancelled' ELSE 'scheduled' END,
        'technician_ids', d -> 'technician_ids',
        'service_category_id', d -> 'service_category_id',
        'arrival_window_start', d -> 'arrival_window_start',
        'arrival_window_end', d -> 'arrival_window_end',
        'trip_started_at', CASE WHEN p_type = 'appointment.trip_started' THEN to_jsonb(stamp) END,
        'completed_at', d -> 'completed_at',
        'cancelled_at', CASE WHEN p_type = 'appointment.cancelled' THEN to_jsonb(stamp) END,
        'cancellation_reason_code', d -> 'cancellation_reason_code',
        'rescheduled_at', CASE WHEN p_type = 'appointment.rescheduled' THEN to_jsonb(stamp) END
      ), cust, job, addr);
    WHEN 'quote.proposed', 'quote.accepted' THEN
      PERFORM crm.merge_record('quote', d ->> 'quote_id', p_at, jsonb_build_object(
        'status', split_part(p_type, '.', 2),
        'total', d -> 'total', 'currency', d -> 'currency',
        'proposed_at', CASE WHEN p_type = 'quote.proposed' THEN to_jsonb(stamp) END,
        'accepted_at', CASE WHEN p_type = 'quote.accepted' THEN to_jsonb(stamp) END,
        'accepted_with', d -> 'accepted_with'
      ), cust, job, addr);
    WHEN 'invoice.paid' THEN
      PERFORM crm.merge_record('invoice', d ->> 'invoice_id', p_at, jsonb_build_object(
        'status', 'paid', 'total', d -> 'total', 'currency', d -> 'currency', 'paid_at', d -> 'paid_at'
      ), cust, job, addr);
      IF d ->> 'transaction_id' IS NOT NULL THEN
        PERFORM crm.merge_record('payment', d ->> 'transaction_id', p_at, jsonb_build_object(
          'status', 'succeeded', 'amount', d -> 'total', 'currency', d -> 'currency',
          'invoice_id', d -> 'invoice_id', 'occurred_at', d -> 'paid_at'
        ), cust, job, addr);
      END IF;
    WHEN 'payment.failed' THEN
      PERFORM crm.merge_record('payment', d ->> 'transaction_id', p_at, jsonb_build_object(
        'status', 'failed', 'amount', d -> 'amount', 'currency', d -> 'currency', 'invoice_id', d -> 'invoice_id',
        'covered_invoice_ids', d -> 'covered_invoice_ids', 'processor', d -> 'processor',
        'payment_type', d -> 'payment_type', 'refund', d -> 'refund', 'occurred_at', to_jsonb(stamp)
      ), cust);
      IF d ->> 'invoice_id' IS NOT NULL THEN
        PERFORM crm.merge_record('invoice', d ->> 'invoice_id', p_at, jsonb_build_object('last_payment_failed_at', stamp), cust);
      END IF;
    WHEN 'membership.created', 'membership.renewed', 'membership.expired' THEN
      PERFORM crm.merge_record('membership', d ->> 'membership_id', p_at, jsonb_build_object(
        'status', CASE WHEN p_type = 'membership.expired' THEN 'expired' ELSE coalesce(d ->> 'status', 'active') END,
        'membership_plan_id', d -> 'membership_plan_id', 'price', d -> 'price', 'currency', d -> 'currency',
        'address_ids', d -> 'address_ids', 'starts_at', d -> 'starts_at', 'ends_at', d -> 'ends_at',
        'renews_at', coalesce(d -> 'next_renewal_at', d -> 'renews_at'),
        'replaced_membership_id', d -> 'replaced_membership_id', 'last_invoice_id', d -> 'invoice_id',
        'created_at', CASE WHEN p_type = 'membership.created' THEN to_jsonb(stamp) END,
        'renewed_at', CASE WHEN p_type = 'membership.renewed' THEN to_jsonb(stamp) END,
        'expired_at', CASE WHEN p_type = 'membership.expired' THEN to_jsonb(stamp) END
      ), cust);
      FOR a IN SELECT jsonb_array_elements_text(coalesce(d -> 'address_ids', '[]'::jsonb)) LOOP
        PERFORM crm.merge_record('address', a, p_at, '{}'::jsonb, cust);
      END LOOP;
      IF d ->> 'invoice_id' IS NOT NULL THEN
        PERFORM crm.merge_record('invoice', d ->> 'invoice_id', p_at, jsonb_build_object('membership_id', d -> 'membership_id'), cust);
      END IF;
    ELSE
      RAISE EXCEPTION 'Unhandled Sera event type: %', p_type;
  END CASE;
END;
$$;

-- Drain unprocessed deliveries, oldest first. Each event is its own subtransaction: a bad one records its error
-- and the rest carry on. Returns how many were handled. Clear processed_at to replay an event.
CREATE OR REPLACE FUNCTION crm.process_sera_events(p_limit integer DEFAULT 500)
RETURNS integer
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  e record;
  ok integer := 0;
  bad integer := 0;
  started timestamptz := clock_timestamp();
BEGIN
  -- One processor at a time (cron and a manual run would otherwise deadlock on shared customer rows).
  IF NOT pg_try_advisory_xact_lock(hashtext('crm.process_sera_events')) THEN RETURN 0; END IF;
  FOR e IN
    SELECT webhook_id, event_type, occurred_at, data FROM public.sera_events
    WHERE processed_at IS NULL ORDER BY occurred_at, received_at LIMIT p_limit
  LOOP
    BEGIN
      PERFORM crm.apply_sera_event(e.event_type, e.occurred_at, e.data);
      UPDATE public.sera_events SET processed_at = now(), process_error = NULL WHERE webhook_id = e.webhook_id;
      ok := ok + 1;
    EXCEPTION
      -- Lock trouble is transient: note it and leave the event for the next run.
      WHEN deadlock_detected OR serialization_failure OR lock_not_available THEN
        UPDATE public.sera_events SET process_error = left(SQLERRM, 500) WHERE webhook_id = e.webhook_id;
        bad := bad + 1;
      WHEN others THEN
        UPDATE public.sera_events SET processed_at = now(), process_error = left(SQLERRM, 500) WHERE webhook_id = e.webhook_id;
        bad := bad + 1;
    END;
  END LOOP;
  IF ok + bad > 0 THEN
    INSERT INTO crm.sync_runs (kind, started_at, finished_at, processed, failed)
    VALUES ('webhook', started, clock_timestamp(), ok, bad);
  END IF;
  RETURN ok + bad;
END;
$$;

-- Typed views for the Hub. Amounts are ARR-internal. Contact details are not in webhooks; they come later from the
-- Sera API or the CustomerContactReport export.
CREATE OR REPLACE VIEW crm.customers WITH (security_invoker = true) AS
SELECT id AS customer_id, attrs ->> 'merged_into_customer_id' AS merged_into_customer_id,
  (attrs ->> 'merged_at')::timestamptz AS merged_at, first_event_at AS first_seen_at, last_event_at AS last_seen_at
FROM crm.sera_records WHERE kind = 'customer';

CREATE OR REPLACE VIEW crm.appointments WITH (security_invoker = true) AS
SELECT id AS appointment_id, customer_id, job_id, address_id, attrs ->> 'status' AS status,
  attrs ->> 'service_category_id' AS service_category_id,
  ARRAY(SELECT jsonb_array_elements_text(coalesce(attrs -> 'technician_ids', '[]'::jsonb))) AS technician_ids,
  (attrs ->> 'arrival_window_start')::timestamptz AS arrival_window_start, (attrs ->> 'arrival_window_end')::timestamptz AS arrival_window_end,
  (attrs ->> 'completed_at')::timestamptz AS completed_at, (attrs ->> 'cancelled_at')::timestamptz AS cancelled_at,
  attrs ->> 'cancellation_reason_code' AS cancellation_reason_code, last_event_at
FROM crm.sera_records WHERE kind = 'appointment';

CREATE OR REPLACE VIEW crm.quotes WITH (security_invoker = true) AS
SELECT id AS quote_id, customer_id, job_id, address_id, attrs ->> 'status' AS status,
  (attrs ->> 'total')::numeric AS total, attrs ->> 'currency' AS currency,
  (attrs ->> 'proposed_at')::timestamptz AS proposed_at, (attrs ->> 'accepted_at')::timestamptz AS accepted_at,
  attrs ->> 'accepted_with' AS accepted_with, last_event_at
FROM crm.sera_records WHERE kind = 'quote';

CREATE OR REPLACE VIEW crm.invoices WITH (security_invoker = true) AS
SELECT id AS invoice_id, customer_id, job_id, address_id, attrs ->> 'status' AS status,
  (attrs ->> 'total')::numeric AS total, attrs ->> 'currency' AS currency, (attrs ->> 'paid_at')::timestamptz AS paid_at,
  attrs ->> 'membership_id' AS membership_id, (attrs ->> 'last_payment_failed_at')::timestamptz AS last_payment_failed_at, last_event_at
FROM crm.sera_records WHERE kind = 'invoice';

CREATE OR REPLACE VIEW crm.payments WITH (security_invoker = true) AS
SELECT id AS transaction_id, customer_id, attrs ->> 'invoice_id' AS invoice_id, attrs ->> 'status' AS status,
  (attrs ->> 'amount')::numeric AS amount, attrs ->> 'currency' AS currency, attrs ->> 'processor' AS processor,
  attrs ->> 'payment_type' AS payment_type, (attrs ->> 'refund')::boolean AS refund, (attrs ->> 'occurred_at')::timestamptz AS occurred_at
FROM crm.sera_records WHERE kind = 'payment';

CREATE OR REPLACE VIEW crm.memberships WITH (security_invoker = true) AS
SELECT id AS membership_id, customer_id, attrs ->> 'status' AS status, attrs ->> 'membership_plan_id' AS membership_plan_id,
  (attrs ->> 'price')::numeric AS price, attrs ->> 'currency' AS currency,
  ARRAY(SELECT jsonb_array_elements_text(coalesce(attrs -> 'address_ids', '[]'::jsonb))) AS address_ids,
  (attrs ->> 'starts_at')::timestamptz AS starts_at, (attrs ->> 'renews_at')::timestamptz AS renews_at,
  (attrs ->> 'ends_at')::timestamptz AS ends_at, (attrs ->> 'expired_at')::timestamptz AS expired_at, last_event_at
FROM crm.sera_records WHERE kind = 'membership';

-- Vault export: one page of one table, as JSON, for scripts/crm-vault.ts. Server key only.
-- Keys sort byte by byte (COLLATE "C") to match the script's ordering check; the default collation
-- orders mixed-case Sera ids differently.
CREATE OR REPLACE FUNCTION public.crm_vault_page(p_table text, p_after text DEFAULT '', p_limit integer DEFAULT 1000)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  lim integer := least(greatest(coalesce(p_limit, 1000), 1), 5000);
  after text := coalesce(p_after, '');
  out jsonb;
BEGIN
  CASE p_table
    WHEN 'crm.sera_records' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('_key', t.kind || ':' || t.id) ORDER BY (t.kind || ':' || t.id) COLLATE "C"), '[]'::jsonb) INTO out
      FROM (SELECT * FROM crm.sera_records WHERE (kind || ':' || id) COLLATE "C" > after COLLATE "C" ORDER BY (kind || ':' || id) COLLATE "C" LIMIT lim) t;
    WHEN 'public.sera_events' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('_key', t.webhook_id) ORDER BY t.webhook_id COLLATE "C"), '[]'::jsonb) INTO out
      FROM (SELECT * FROM public.sera_events WHERE webhook_id COLLATE "C" > after COLLATE "C" ORDER BY webhook_id COLLATE "C" LIMIT lim) t;
    WHEN 'public.sera_customers' THEN
      -- One row per customer location (crm-contact-export.sql).
      SELECT coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('_key', lpad(t.sera_customer_id::text, 20, '0') || ':' || lpad(t.location_index::text, 6, '0')) ORDER BY t.sera_customer_id, t.location_index), '[]'::jsonb) INTO out
      FROM (SELECT * FROM public.sera_customers WHERE lpad(sera_customer_id::text, 20, '0') || ':' || lpad(location_index::text, 6, '0') > after ORDER BY sera_customer_id, location_index LIMIT lim) t;
    -- The Hub's own layer (crm-hub-layer.sql, applied after this file; plpgsql resolves these at call time).
    WHEN 'crm.hub_notes' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('_key', lpad(t.id::text, 20, '0')) ORDER BY t.id), '[]'::jsonb) INTO out
      FROM (SELECT * FROM crm.hub_notes WHERE lpad(id::text, 20, '0') > after ORDER BY id LIMIT lim) t;
    WHEN 'crm.hub_tags' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('_key', t.customer_id || ':' || t.tag) ORDER BY (t.customer_id || ':' || t.tag) COLLATE "C"), '[]'::jsonb) INTO out
      FROM (SELECT * FROM crm.hub_tags WHERE (customer_id || ':' || tag) COLLATE "C" > after COLLATE "C" ORDER BY (customer_id || ':' || tag) COLLATE "C" LIMIT lim) t;
    WHEN 'crm.hub_segments' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('_key', t.id::text) ORDER BY t.id::text COLLATE "C"), '[]'::jsonb) INTO out
      FROM (SELECT * FROM crm.hub_segments WHERE id::text COLLATE "C" > after COLLATE "C" ORDER BY id::text COLLATE "C" LIMIT lim) t;
    WHEN 'crm.hub_activity' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('_key', lpad(t.id::text, 20, '0')) ORDER BY t.id), '[]'::jsonb) INTO out
      FROM (SELECT * FROM crm.hub_activity WHERE lpad(id::text, 20, '0') > after ORDER BY id LIMIT lim) t;
    ELSE
      RAISE EXCEPTION 'Not a vault table: %', p_table;
  END CASE;
  RETURN out;
END;
$$;

-- Lets the vault script record its run without exposing crm.sync_runs.
CREATE OR REPLACE FUNCTION public.crm_record_vault_run(p_started timestamptz, p_rows integer, p_note text)
RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path TO ''
AS $$
  INSERT INTO crm.sync_runs (kind, started_at, finished_at, processed, note) VALUES ('vault', p_started, now(), p_rows, left(p_note, 500));
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA crm FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA crm FROM PUBLIC, anon, authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA crm TO service_role;
REVOKE ALL ON FUNCTION public.crm_vault_page(text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_record_vault_run(timestamptz, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_vault_page(text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_record_vault_run(timestamptz, integer, text) TO service_role;

-- Every five minutes; a quiet run writes nothing.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'crm-process-sera-events';
SELECT cron.schedule('crm-process-sera-events', '*/5 * * * *', 'select crm.process_sera_events(500);');

COMMIT;
