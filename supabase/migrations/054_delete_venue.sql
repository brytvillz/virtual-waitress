-- ============================================================
-- MIGRATION 054: delete_venue + venue_delete_preview
--
-- PURPOSE
-- There is no UI path to remove a single venue. This fills that
-- gap with two functions:
--
--   venue_delete_preview(p_restaurant_id)
--     Read-only. Returns the same tbl/cnt rows as delete_venue
--     (plus an open_tabs row) so the caller can see what is at
--     stake before committing. Only checks ownership; guard 2
--     and guard 3 are intentionally absent so the preview works
--     on any owned venue including those that cannot be deleted.
--
--   delete_venue(p_restaurant_id)
--     Destructive. Three guards before anything is touched:
--       not_venue_owner        — caller does not own this venue
--       only_venue             — this is the caller's last venue
--       venue_has_real_orders  — venue has orders where is_test = false
--     On success returns the same receipt rows so the caller can
--     confirm what was removed.
--
-- A venue with real trading history is undeletable by delete_venue.
-- A test branch created minutes ago deletes cleanly.
--
-- OUTPUT COLUMNS
-- Both functions return TABLE (tbl text, cnt bigint).
-- Column names are 'tbl' and 'cnt' (not 'table_name'/'removed')
-- because RETURNS TABLE promotes column names into PLpgSQL output
-- variables. Short, distinct names prevent the 42702 ambiguous-
-- reference error documented in migration 053.
--
-- ON DELETE CASCADE handles all child removal. The tables cleared:
--   tables, orders, order_items (via orders), waiter_calls,
--   push_subscriptions, staff, menu_categories, menu_items,
--   shift_assignments, devices, device_pairing_codes,
--   void_requests, order_history, cancellation_requests,
--   tabs, order_throttle_rejections
-- ============================================================

BEGIN;

-- ── 1. venue_delete_preview ───────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.venue_delete_preview(p_restaurant_id uuid)
RETURNS TABLE (tbl text, cnt bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tables                     bigint := 0;
  v_orders                     bigint := 0;
  v_order_items                bigint := 0;
  v_waiter_calls               bigint := 0;
  v_push_subscriptions         bigint := 0;
  v_staff                      bigint := 0;
  v_menu_categories            bigint := 0;
  v_menu_items                 bigint := 0;
  v_shift_assignments          bigint := 0;
  v_devices                    bigint := 0;
  v_device_pairing_codes       bigint := 0;
  v_void_requests              bigint := 0;
  v_order_history              bigint := 0;
  v_cancellation_requests      bigint := 0;
  v_tabs                       bigint := 0;
  v_open_tabs                  bigint := 0;
  v_order_throttle_rejections  bigint := 0;
BEGIN

  -- Ownership guard only. Guards 2 and 3 are absent so the preview
  -- works on any owned venue, including ones that cannot be deleted
  -- (last venue, or venue with real orders). The caller can see what
  -- is at stake and then attempt delete_venue, which will refuse.
  IF NOT public.owns_restaurant(p_restaurant_id) THEN
    RAISE EXCEPTION 'not_venue_owner';
  END IF;

  SELECT count(*) INTO v_tables                    FROM public.tables                    WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_orders                    FROM public.orders                    WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_order_items               FROM public.order_items oi            JOIN public.orders o ON o.id = oi.order_id WHERE o.restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_waiter_calls              FROM public.waiter_calls              WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_push_subscriptions        FROM public.push_subscriptions        WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_staff                     FROM public.staff                     WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_menu_categories           FROM public.menu_categories           WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_menu_items                FROM public.menu_items                WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_shift_assignments         FROM public.shift_assignments         WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_devices                   FROM public.devices                   WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_device_pairing_codes      FROM public.device_pairing_codes      WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_void_requests             FROM public.void_requests             WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_order_history             FROM public.order_history             WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_cancellation_requests     FROM public.cancellation_requests     WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_tabs                      FROM public.tabs                      WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_open_tabs                 FROM public.tabs                      WHERE restaurant_id = p_restaurant_id AND status = 'open';
  SELECT count(*) INTO v_order_throttle_rejections FROM public.order_throttle_rejections WHERE restaurant_id = p_restaurant_id;

  tbl := 'tables';                    cnt := v_tables;                     RETURN NEXT;
  tbl := 'orders';                    cnt := v_orders;                     RETURN NEXT;
  tbl := 'order_items';               cnt := v_order_items;                RETURN NEXT;
  tbl := 'waiter_calls';              cnt := v_waiter_calls;               RETURN NEXT;
  tbl := 'push_subscriptions';        cnt := v_push_subscriptions;         RETURN NEXT;
  tbl := 'staff';                     cnt := v_staff;                      RETURN NEXT;
  tbl := 'menu_categories';           cnt := v_menu_categories;            RETURN NEXT;
  tbl := 'menu_items';                cnt := v_menu_items;                 RETURN NEXT;
  tbl := 'shift_assignments';         cnt := v_shift_assignments;          RETURN NEXT;
  tbl := 'devices';                   cnt := v_devices;                    RETURN NEXT;
  tbl := 'device_pairing_codes';      cnt := v_device_pairing_codes;       RETURN NEXT;
  tbl := 'void_requests';             cnt := v_void_requests;              RETURN NEXT;
  tbl := 'order_history';             cnt := v_order_history;              RETURN NEXT;
  tbl := 'cancellation_requests';     cnt := v_cancellation_requests;      RETURN NEXT;
  tbl := 'tabs';                      cnt := v_tabs;                       RETURN NEXT;
  tbl := 'open_tabs';                 cnt := v_open_tabs;                  RETURN NEXT;
  tbl := 'order_throttle_rejections'; cnt := v_order_throttle_rejections;  RETURN NEXT;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_delete_preview(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_delete_preview(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_delete_preview(uuid) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_delete_preview(uuid) TO authenticated;


-- ── 2. delete_venue ───────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.delete_venue(p_restaurant_id uuid)
RETURNS TABLE (tbl text, cnt bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tables                     bigint := 0;
  v_orders                     bigint := 0;
  v_order_items                bigint := 0;
  v_waiter_calls               bigint := 0;
  v_push_subscriptions         bigint := 0;
  v_staff                      bigint := 0;
  v_menu_categories            bigint := 0;
  v_menu_items                 bigint := 0;
  v_shift_assignments          bigint := 0;
  v_devices                    bigint := 0;
  v_device_pairing_codes       bigint := 0;
  v_void_requests              bigint := 0;
  v_order_history              bigint := 0;
  v_cancellation_requests      bigint := 0;
  v_tabs                       bigint := 0;
  v_order_throttle_rejections  bigint := 0;
BEGIN

  -- Guard 1: ownership.
  -- owns_restaurant checks owner_id = auth.uid() strictly (migration 051).
  -- Managers fail here with not_venue_owner, which is the correct error.
  IF NOT public.owns_restaurant(p_restaurant_id) THEN
    RAISE EXCEPTION 'not_venue_owner';
  END IF;

  -- Guard 2: not the caller's last venue.
  -- Use delete-account to remove your last venue.
  IF (
    SELECT count(*) FROM public.restaurants
    WHERE owner_id = auth.uid()
  ) <= 1 THEN
    RAISE EXCEPTION 'only_venue';
  END IF;

  -- Guard 3: no real trading history.
  -- is_test = false means a real customer or staff member placed that
  -- order. Any such order makes the venue permanently undeletable here.
  IF EXISTS (
    SELECT 1 FROM public.orders
    WHERE restaurant_id = p_restaurant_id
      AND is_test = false
  ) THEN
    RAISE EXCEPTION 'venue_has_real_orders';
  END IF;

  -- Capture row counts before the delete fires.
  -- order_items has no direct restaurant_id FK; count via orders join.
  SELECT count(*) INTO v_tables                    FROM public.tables                    WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_orders                    FROM public.orders                    WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_order_items               FROM public.order_items oi            JOIN public.orders o ON o.id = oi.order_id WHERE o.restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_waiter_calls              FROM public.waiter_calls              WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_push_subscriptions        FROM public.push_subscriptions        WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_staff                     FROM public.staff                     WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_menu_categories           FROM public.menu_categories           WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_menu_items                FROM public.menu_items                WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_shift_assignments         FROM public.shift_assignments         WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_devices                   FROM public.devices                   WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_device_pairing_codes      FROM public.device_pairing_codes      WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_void_requests             FROM public.void_requests             WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_order_history             FROM public.order_history             WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_cancellation_requests     FROM public.cancellation_requests     WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_tabs                      FROM public.tabs                      WHERE restaurant_id = p_restaurant_id;
  SELECT count(*) INTO v_order_throttle_rejections FROM public.order_throttle_rejections WHERE restaurant_id = p_restaurant_id;

  -- Delete the venue row. ON DELETE CASCADE fires and removes everything
  -- above in one transaction.
  DELETE FROM public.restaurants WHERE id = p_restaurant_id;

  tbl := 'restaurants';               cnt := 1;                            RETURN NEXT;
  tbl := 'tables';                    cnt := v_tables;                     RETURN NEXT;
  tbl := 'orders';                    cnt := v_orders;                     RETURN NEXT;
  tbl := 'order_items';               cnt := v_order_items;                RETURN NEXT;
  tbl := 'waiter_calls';              cnt := v_waiter_calls;               RETURN NEXT;
  tbl := 'push_subscriptions';        cnt := v_push_subscriptions;         RETURN NEXT;
  tbl := 'staff';                     cnt := v_staff;                      RETURN NEXT;
  tbl := 'menu_categories';           cnt := v_menu_categories;            RETURN NEXT;
  tbl := 'menu_items';                cnt := v_menu_items;                 RETURN NEXT;
  tbl := 'shift_assignments';         cnt := v_shift_assignments;          RETURN NEXT;
  tbl := 'devices';                   cnt := v_devices;                    RETURN NEXT;
  tbl := 'device_pairing_codes';      cnt := v_device_pairing_codes;       RETURN NEXT;
  tbl := 'void_requests';             cnt := v_void_requests;              RETURN NEXT;
  tbl := 'order_history';             cnt := v_order_history;              RETURN NEXT;
  tbl := 'cancellation_requests';     cnt := v_cancellation_requests;      RETURN NEXT;
  tbl := 'tabs';                      cnt := v_tabs;                       RETURN NEXT;
  tbl := 'order_throttle_rejections'; cnt := v_order_throttle_rejections;  RETURN NEXT;
END;
$$;

-- Called via supabase.rpc() by an authenticated owner.
-- anon must not reach this. PUBLIC is revoked to cover the Supabase
-- platform grant that cannot be suppressed via the Management API
-- (see AGENTS.md and migration 043). Both halves must be revoked;
-- neither alone is sufficient. GRANT to authenticated restores access
-- for the logged-in dashboard user, the only legitimate caller.
REVOKE EXECUTE ON FUNCTION public.delete_venue(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.delete_venue(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.delete_venue(uuid) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.delete_venue(uuid) TO authenticated;

COMMIT;
