-- ============================================================
-- MIGRATION 064: range versions of ledger functions + payment
-- history range function
--
-- Does NOT modify venue_waiter_ledger, waiter_collection_detail,
-- venue_counter_sales, or counter_sales_detail. All new names.
--
-- Permission: owns_restaurant only. These are history / analytics
-- queries for the admin dashboard. Bar devices do not need them.
--
-- Functions added:
--   venue_waiter_ledger_range       (restaurant, from, to)
--   waiter_collection_detail_range  (restaurant, waiter, from, to)
--   venue_counter_sales_range       (restaurant, from, to)
--   counter_sales_detail_range      (restaurant, from, to)
--   venue_payment_history_range     (restaurant, from, to)
-- ============================================================

BEGIN;

-- ── 1. venue_waiter_ledger_range ─────────────────────────────────────────────
-- One row per waiter: total bottles and amount owed across the date range.
-- p_from and p_to are both inclusive (business_day BETWEEN p_from AND p_to).

CREATE FUNCTION public.venue_waiter_ledger_range(
  p_restaurant_id uuid,
  p_from          date,
  p_to            date
)
RETURNS TABLE (
  waiter_name text,
  bottles     bigint,
  total_owed  numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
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
    WHERE o.restaurant_id  = p_restaurant_id
      AND o.business_day  BETWEEN p_from AND p_to
      AND o.collected_at   IS NOT NULL
      AND o.is_test        = false
      AND oi.station       = 'bar'
      AND oi.item_status   IS DISTINCT FROM 'voided'
    GROUP BY o.collected_by, s.name
    ORDER BY sum(oi.price * oi.quantity) DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger_range(uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger_range(uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger_range(uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_waiter_ledger_range(uuid, date, date) TO authenticated;

-- ── 2. waiter_collection_detail_range ────────────────────────────────────────
-- Per-item drill-down for one waiter over a range.
-- Includes business_day so the UI can group by day.

CREATE FUNCTION public.waiter_collection_detail_range(
  p_restaurant_id uuid,
  p_waiter_id     uuid,
  p_from          date,
  p_to            date
)
RETURNS TABLE (
  business_day date,
  tab_number   integer,
  drink_name   text,
  qty          integer,
  unit_price   integer,
  line_total   numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
BEGIN
  IF NOT public.owns_restaurant(p_restaurant_id) THEN
    RAISE EXCEPTION 'permission_denied';
  END IF;

  RETURN QUERY
    SELECT
      o.business_day                        AS business_day,
      o.table_number                        AS tab_number,
      oi.item_name                          AS drink_name,
      oi.quantity                           AS qty,
      oi.price                              AS unit_price,
      (oi.quantity * oi.price)::numeric     AS line_total
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    WHERE o.restaurant_id  = p_restaurant_id
      AND o.business_day  BETWEEN p_from AND p_to
      AND o.collected_at   IS NOT NULL
      AND o.collected_by   = p_waiter_id
      AND o.is_test        = false
      AND oi.station       = 'bar'
      AND oi.item_status   IS DISTINCT FROM 'voided'
    ORDER BY o.business_day DESC, o.table_number NULLS LAST, oi.item_name, oi.price;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail_range(uuid, uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail_range(uuid, uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail_range(uuid, uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.waiter_collection_detail_range(uuid, uuid, date, date) TO authenticated;

-- ── 3. venue_counter_sales_range ─────────────────────────────────────────────
-- Bar's own counter sales per business day over a range.

CREATE FUNCTION public.venue_counter_sales_range(
  p_restaurant_id uuid,
  p_from          date,
  p_to            date
)
RETURNS TABLE (
  business_day date,
  bottles      bigint,
  total        numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
BEGIN
  IF NOT public.owns_restaurant(p_restaurant_id) THEN
    RAISE EXCEPTION 'permission_denied';
  END IF;

  RETURN QUERY
    SELECT
      o.business_day                             AS business_day,
      COALESCE(sum(oi.quantity), 0)::bigint      AS bottles,
      COALESCE(sum(oi.price * oi.quantity), 0)::numeric AS total
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    WHERE o.restaurant_id  = p_restaurant_id
      AND o.business_day  BETWEEN p_from AND p_to
      AND o.source         = 'counter'
      AND o.status         IN ('ready', 'served')
      AND o.is_test        = false
      AND oi.station       = 'bar'
      AND oi.item_status   IS DISTINCT FROM 'voided'
    GROUP BY o.business_day
    ORDER BY o.business_day DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_counter_sales_range(uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_counter_sales_range(uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_counter_sales_range(uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_counter_sales_range(uuid, date, date) TO authenticated;

-- ── 4. counter_sales_detail_range ────────────────────────────────────────────
-- Per-item counter sales over a range; includes business_day for grouping.

CREATE FUNCTION public.counter_sales_detail_range(
  p_restaurant_id uuid,
  p_from          date,
  p_to            date
)
RETURNS TABLE (
  business_day date,
  tab_number   integer,
  drink_name   text,
  qty          integer,
  unit_price   integer,
  line_total   numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
BEGIN
  IF NOT public.owns_restaurant(p_restaurant_id) THEN
    RAISE EXCEPTION 'permission_denied';
  END IF;

  RETURN QUERY
    SELECT
      o.business_day                        AS business_day,
      o.table_number                        AS tab_number,
      oi.item_name                          AS drink_name,
      oi.quantity                           AS qty,
      oi.price                              AS unit_price,
      (oi.quantity * oi.price)::numeric     AS line_total
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    WHERE o.restaurant_id  = p_restaurant_id
      AND o.business_day  BETWEEN p_from AND p_to
      AND o.source         = 'counter'
      AND o.status         IN ('ready', 'served')
      AND o.is_test        = false
      AND oi.station       IS DISTINCT FROM 'kitchen'
      AND oi.item_status   IS DISTINCT FROM 'voided'
    ORDER BY o.business_day DESC, o.table_number NULLS LAST, oi.item_name, oi.price;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.counter_sales_detail_range(uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.counter_sales_detail_range(uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.counter_sales_detail_range(uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.counter_sales_detail_range(uuid, date, date) TO authenticated;

-- ── 5. venue_payment_history_range ───────────────────────────────────────────
-- Payment method breakdown for paid non-test non-counter orders in a range.
-- NULL payment_method = paid but method not recorded (legacy / quick-mark).

CREATE FUNCTION public.venue_payment_history_range(
  p_restaurant_id uuid,
  p_from          date,
  p_to            date
)
RETURNS TABLE (
  payment_method text,
  order_count    bigint,
  total          numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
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
      AND o.is_paid       = true
      AND o.is_test       = false
      AND o.status        != 'cancelled'
    GROUP BY o.payment_method
    ORDER BY sum(o.total) DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_payment_history_range(uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_payment_history_range(uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_payment_history_range(uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_payment_history_range(uuid, date, date) TO authenticated;

COMMIT;
