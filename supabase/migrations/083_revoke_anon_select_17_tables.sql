-- 083_revoke_anon_select_17_tables.sql
-- Remove SELECT from anon on tables that have the grant but no SELECT policy.
-- These tables return 0 rows to anon today (RLS blocks all reads), but the
-- grant means RLS is the only gate. Removing the grant adds a second layer.
--
-- Kept: menu_categories, menu_items, hero_slides (public menu browsing),
--       restaurants column-scoped SELECT (slug/name/etc for menu loading),
--       waiter_calls INSERT (customers call waiters — INSERT stays).
--
-- Note: supabase_admin's default privilege (arwdDxtm → anon on new tables)
-- cannot be changed (permission denied). Per-table REVOKE is still required
-- for every new table we create. See AGENTS.md platform limitation section.

REVOKE SELECT ON TABLE
  public.cancellation_requests,
  public.device_pairing_codes,
  public.devices,
  public.order_history,
  public.order_items,
  public.order_throttle_rejections,
  public.orders,
  public.pairing_attempts,
  public.promo_codes,
  public.push_subscriptions,
  public.shift_assignments,
  public.signup_attempts,
  public.staff,
  public.tables,
  public.tabs,
  public.void_requests,
  public.waiter_calls
FROM anon;

-- Remove SELECT from anon in postgres-role default privileges so future tables
-- do not automatically inherit it from the postgres half.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE SELECT ON TABLES FROM anon;
