-- ============================================================
-- MIGRATION 055: Add real_orders row to venue_delete_preview
--
-- PROBLEM
-- venue_delete_preview (migration 054) returns a total order count.
-- delete_venue guard 3 refuses only when orders.is_test = false.
-- A venue whose orders were all marked as test passes guard 3 and
-- is deleted. The total count gives no indication of which way the
-- guard will go, so the caller cannot tell whether confirming will
-- delete or refuse.
--
-- FIX
-- Replace venue_delete_preview with a version that returns a
-- real_orders row first — the count of orders where is_test = false.
-- The rule becomes unambiguous: real_orders = 0 means deletion will
-- proceed; real_orders > 0 means delete_venue will refuse.
--
-- delete_venue is not changed. Its guard 3 logic is correct.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.venue_delete_preview(p_restaurant_id uuid)
RETURNS TABLE (tbl text, cnt bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_real_orders                bigint := 0;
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

  -- real_orders is the guard condition in delete_venue.
  -- Returned first so the caller sees it before any other count.
  SELECT count(*) INTO v_real_orders  FROM public.orders WHERE restaurant_id = p_restaurant_id AND is_test = false;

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

  -- real_orders comes first. Always returned even when zero — zero is the
  -- meaningful state (deletion will proceed); non-zero means delete_venue
  -- will refuse with venue_has_real_orders.
  tbl := 'real_orders';               cnt := v_real_orders;                RETURN NEXT;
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

COMMIT;
