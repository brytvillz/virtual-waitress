-- Migration 090: Plan enforcement in Postgres
--
-- Adds plan_lapsed_mode column, plan_is_lapsed() and plan_history_floor()
-- functions, narrows SELECT policies on orders/order_items so lapsed venues
-- see at most the last 7 business days (history_window/read_only modes), and
-- blocks new order-item inserts in read_only mode.
--
-- CRITICAL: plan_status is 'active' on every production row including venues
-- whose plan expired. plan_is_lapsed() NEVER checks plan_status.

BEGIN;

-- ─── 1. Add plan_lapsed_mode column ───────────────────────────────────────────

ALTER TABLE public.restaurants
  ADD COLUMN plan_lapsed_mode text NOT NULL DEFAULT 'history_window'
  CHECK (plan_lapsed_mode IN ('history_window','read_only','nag_only'));

-- ─── 2. plan_is_lapsed() ──────────────────────────────────────────────────────
-- Returns true when plan_expires_at IS NOT NULL AND plan_expires_at <= now().
-- Does NOT check plan_status (always 'active' in production — see migration notes).
-- A venue with plan_expires_at = NULL is NEVER lapsed.

CREATE OR REPLACE FUNCTION public.plan_is_lapsed(p_restaurant uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    plan_expires_at IS NOT NULL
    AND plan_expires_at <= now()
  FROM public.restaurants
  WHERE id = p_restaurant;
$$;

REVOKE EXECUTE ON FUNCTION public.plan_is_lapsed(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.plan_is_lapsed(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.plan_is_lapsed(uuid) FROM authenticated;
-- Called from RLS policies evaluated for authenticated users (owner and manager
-- policies on orders/order_items).  Also granted to anon so any future anon
-- policy on these tables does not 403 unexpectedly.
GRANT EXECUTE ON FUNCTION public.plan_is_lapsed(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.plan_is_lapsed(uuid) TO anon;

-- ─── 3. plan_history_floor() ──────────────────────────────────────────────────
-- Returns the earliest business_day that is visible under the current plan mode.
-- NULL means no restriction (not lapsed, or nag_only mode).
-- Uses order_business_day() from migration 049 — NOT current_date.

CREATE OR REPLACE FUNCTION public.plan_history_floor(p_restaurant uuid)
RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mode text;
BEGIN
  IF NOT COALESCE(public.plan_is_lapsed(p_restaurant), false) THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(plan_lapsed_mode, 'history_window')
  INTO   v_mode
  FROM   public.restaurants
  WHERE  id = p_restaurant;

  IF COALESCE(v_mode, '') = 'nag_only' THEN
    RETURN NULL;
  END IF;

  -- history_window or read_only: today's business day minus 6 gives a 7-day window
  -- (today D, plus D-1 through D-6).
  RETURN public.order_business_day(p_restaurant, now()) - 6;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.plan_history_floor(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.plan_history_floor(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.plan_history_floor(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.plan_history_floor(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.plan_history_floor(uuid) TO anon;

-- ─── 4. Amend owner SELECT policies ───────────────────────────────────────────

DROP POLICY IF EXISTS "owner_read_orders" ON public.orders;
CREATE POLICY "owner_read_orders" ON public.orders
  FOR SELECT USING (
    restaurant_id IN (
      SELECT id FROM public.restaurants WHERE owner_id = auth.uid()
    )
    AND business_day >= COALESCE(public.plan_history_floor(restaurant_id), '-infinity'::date)
  );

DROP POLICY IF EXISTS "owner_read_order_items" ON public.order_items;
CREATE POLICY "owner_read_order_items" ON public.order_items
  FOR SELECT USING (
    order_id IN (
      SELECT o.id FROM public.orders o
      WHERE  o.restaurant_id IN (
               SELECT id FROM public.restaurants WHERE owner_id = auth.uid()
             )
      AND    o.business_day >= COALESCE(public.plan_history_floor(o.restaurant_id), '-infinity'::date)
    )
  );

-- ─── 5. Narrow staff_read_* to waiters only ───────────────────────────────────
-- Managers are now served by the new manager_read_* policies below, which
-- include the plan floor.  Adding the role guard here preserves waiter access
-- exactly as it was (waiters see all orders for their venue, no floor).

DROP POLICY IF EXISTS "staff_read_orders" ON public.orders;
CREATE POLICY "staff_read_orders" ON public.orders
  FOR SELECT USING (
    restaurant_id = public.current_staff_restaurant()
    AND NOT public.is_any_device()
    AND COALESCE(public.current_staff_role(), '') = 'waiter'
  );

DROP POLICY IF EXISTS "staff_read_order_items" ON public.order_items;
CREATE POLICY "staff_read_order_items" ON public.order_items
  FOR SELECT USING (
    order_id IN (
      SELECT id FROM public.orders
      WHERE  restaurant_id = public.current_staff_restaurant()
    )
    AND NOT public.is_any_device()
    AND COALESCE(public.current_staff_role(), '') = 'waiter'
  );

-- ─── 6. New manager SELECT policies with floor ────────────────────────────────

DROP POLICY IF EXISTS "manager_read_orders" ON public.orders;
CREATE POLICY "manager_read_orders" ON public.orders
  FOR SELECT USING (
    restaurant_id = public.current_staff_restaurant()
    AND NOT public.is_any_device()
    AND COALESCE(public.current_staff_role(), '') = 'manager'
    AND business_day >= COALESCE(public.plan_history_floor(restaurant_id), '-infinity'::date)
  );

DROP POLICY IF EXISTS "manager_read_order_items" ON public.order_items;
CREATE POLICY "manager_read_order_items" ON public.order_items
  FOR SELECT USING (
    order_id IN (
      SELECT o.id FROM public.orders o
      WHERE  o.restaurant_id = public.current_staff_restaurant()
      AND    o.business_day >= COALESCE(public.plan_history_floor(o.restaurant_id), '-infinity'::date)
    )
    AND NOT public.is_any_device()
    AND COALESCE(public.current_staff_role(), '') = 'manager'
  );

-- ─── 7. Amend SECURITY DEFINER history RPCs to add floor ──────────────────────
-- These functions bypass RLS (SECURITY DEFINER runs as postgres).  The floor
-- must be applied inside the function body for it to have any effect on the
-- history screens.

CREATE OR REPLACE FUNCTION public.venue_payment_history_range(
  p_restaurant_id uuid, p_from date, p_to date
)
RETURNS TABLE(payment_method text, order_count bigint, total numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'auth', 'pg_temp'
AS $$
BEGIN
  IF NOT public.owns_restaurant(p_restaurant_id) THEN
    RAISE EXCEPTION 'permission_denied';
  END IF;

  RETURN QUERY
    SELECT
      COALESCE(o.payment_method, 'unknown') AS payment_method,
      count(*)::bigint                      AS order_count,
      sum(o.total)::numeric                 AS total
    FROM  public.orders o
    WHERE o.restaurant_id = p_restaurant_id
      AND o.business_day BETWEEN p_from AND p_to
      AND o.business_day >= COALESCE(public.plan_history_floor(p_restaurant_id), '-infinity'::date)
      AND o.is_paid       = true
      AND o.is_test       = false
      AND o.status        != 'cancelled'
    GROUP BY o.payment_method
    ORDER BY sum(o.total) DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.venue_waiter_ledger_range(
  p_restaurant_id uuid, p_from date, p_to date
)
RETURNS TABLE(waiter_name text, bottles bigint, total_owed numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'auth', 'pg_temp'
AS $$
BEGIN
  IF NOT public.owns_restaurant(p_restaurant_id) THEN
    RAISE EXCEPTION 'permission_denied';
  END IF;

  RETURN QUERY
    SELECT
      COALESCE(s.name, o.collected_by::text) AS waiter_name,
      sum(oi.quantity)::bigint               AS bottles,
      sum(oi.price * oi.quantity)::numeric   AS total_owed
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    LEFT  JOIN public.staff  s  ON s.id = o.collected_by
    WHERE o.restaurant_id = p_restaurant_id
      AND o.business_day  BETWEEN p_from AND p_to
      AND o.business_day  >= COALESCE(public.plan_history_floor(p_restaurant_id), '-infinity'::date)
      AND o.collected_at  IS NOT NULL
      AND o.is_test       = false
      AND oi.station      IS DISTINCT FROM 'kitchen'
      AND oi.item_status  IS DISTINCT FROM 'voided'
    GROUP BY o.collected_by, s.name
    ORDER BY sum(oi.price * oi.quantity) DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.venue_counter_sales_range(
  p_restaurant_id uuid, p_from date, p_to date
)
RETURNS TABLE(business_day date, bottles bigint, total numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'auth', 'pg_temp'
AS $$
BEGIN
  IF NOT public.owns_restaurant(p_restaurant_id) THEN
    RAISE EXCEPTION 'permission_denied';
  END IF;

  RETURN QUERY
    SELECT
      o.business_day                                    AS business_day,
      COALESCE(sum(oi.quantity), 0)::bigint             AS bottles,
      COALESCE(sum(oi.price * oi.quantity), 0)::numeric AS total
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    WHERE o.restaurant_id = p_restaurant_id
      AND o.business_day  BETWEEN p_from AND p_to
      AND o.business_day  >= COALESCE(public.plan_history_floor(p_restaurant_id), '-infinity'::date)
      AND o.source        = 'counter'
      AND o.status        IN ('ready', 'served')
      AND o.is_test       = false
      AND oi.station      IS DISTINCT FROM 'kitchen'
      AND oi.item_status  IS DISTINCT FROM 'voided'
    GROUP BY o.business_day
    ORDER BY o.business_day DESC;
END;
$$;

-- ─── 8. Amend enforce_waiter_order_item_insert for read_only mode ──────────────
-- This trigger function is not SECURITY DEFINER; it runs as the inserting role
-- (authenticated for waiter app users).  plan_is_lapsed() is granted to
-- authenticated above so the call is permitted.
-- COALESCE on every role/boolean read per task spec.

CREATE OR REPLACE FUNCTION public.enforce_waiter_order_item_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_price         int;
  v_station       text;
  v_item_rest_id  uuid;
  v_order_rest_id uuid;
  v_lapsed_mode   text;
BEGIN
  IF NEW.menu_item_id IS NULL THEN
    RAISE EXCEPTION
      'order_items: menu_item_id is required — the legacy customer passthrough has been removed';
  END IF;

  SELECT price, station, restaurant_id
  INTO   v_price, v_station, v_item_rest_id
  FROM   public.menu_items
  WHERE  id = NEW.menu_item_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Menu item % does not exist', NEW.menu_item_id;
  END IF;

  SELECT restaurant_id
  INTO   v_order_rest_id
  FROM   public.orders
  WHERE  id = NEW.order_id;

  -- read_only mode: block new order items when the venue's plan is lapsed.
  IF COALESCE(public.plan_is_lapsed(v_order_rest_id), false) THEN
    SELECT COALESCE(plan_lapsed_mode, 'history_window')
    INTO   v_lapsed_mode
    FROM   public.restaurants
    WHERE  id = v_order_rest_id;

    IF COALESCE(v_lapsed_mode, '') = 'read_only' THEN
      RAISE EXCEPTION
        'Orders are paused — your venue''s subscription has lapsed. Contact support to continue.';
    END IF;
  END IF;

  IF v_item_rest_id IS DISTINCT FROM v_order_rest_id THEN
    RAISE EXCEPTION
      'Item % does not belong to this venue — cannot attach it to this order',
      NEW.menu_item_id;
  END IF;

  NEW.price   := v_price;
  NEW.station := v_station;

  RETURN NEW;
END;
$$;

COMMIT;
