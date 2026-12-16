-- Migration 074: Record the column-scoped SELECT grants on public.restaurants
-- that exist on the live database but were never written into a migration file.
--
-- Background
-- ----------
-- public.restaurants does NOT have a table-level SELECT grant for anon.
-- Instead, anon holds SELECT on specific columns only. This is deliberate:
-- the table also contains owner_id, plan, plan_status, plan_expires_at,
-- plan_started_at, trial_ends_at, signup_promo_id, and operational config
-- columns (thresholds, billing_cycle, etc.) that must not be readable by
-- anonymous customers. A table-level grant would expose all of them.
--
-- The column-scoped grants were created by hand on the live database outside
-- the migration history. This file is the authoritative record of exactly
-- which columns are granted. GRANT is idempotent -- re-stating a grant that
-- already exists changes nothing.
--
-- Do NOT convert this into a table-level grant.
--
-- Columns intentionally NOT granted to anon (private / billing / operational):
--   alert_sound, alert_staff_phones, billing_cycle, business_day_start,
--   created_at, max_tables_per_waiter, owner_id, plan, plan_expires_at,
--   plan_started_at, plan_status, signup_promo_id, thresh_call_amber,
--   thresh_call_escalate, thresh_call_red, thresh_order_amber,
--   thresh_order_escalate, thresh_order_red, thresh_ready_amber,
--   thresh_ready_escalate, thresh_ready_red, trial_ends_at, uses_table_numbers
--
-- Verified live on 2026-12-16 via information_schema.column_privileges.
-- Migration 073 added address and phone to this set (they were omitted when
-- migration 071 added those columns, causing a production outage on 2026-12-16).

GRANT SELECT (
  accent_color,
  ada_emoji,
  ada_idle,
  ada_name,
  ada_welcome,
  address,
  allow_call_waiter,
  customer_ordering_enabled,
  id,
  menu_theme,
  name,
  phone,
  slug,
  tagline,
  timezone,
  whatsapp
) ON public.restaurants TO anon;
