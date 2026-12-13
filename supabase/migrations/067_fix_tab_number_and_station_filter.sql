-- Migration 067 — fix tab_number and station filter in live drill-down functions
--
-- Root cause 1: five functions from 062 and 064 read o.table_number where
-- they should read o.tab_number. table_number is always null (physical tables
-- were removed). tab_number is a denormalized column stamped from tabs.tab_number
-- at INSERT time (migration 025). All drill-down tab_number columns have been
-- returning null since deployment.
--
-- Root cause 2: waiter_collection_detail_range, venue_counter_sales_range, and
-- venue_waiter_ledger_range use oi.station = 'bar'. Migration 061 changed the
-- convention to IS DISTINCT FROM 'kitchen' so unclassified items count as drinks.
-- These three were written before the flip and were not updated. counter_sales_detail
-- and counter_sales_detail_range already use IS DISTINCT FROM 'kitchen'.
--
-- Functions recreated here:
--   counter_sales_detail            (062) — tab_number only
--   waiter_collection_detail_range  (064) — tab_number + station filter
--   counter_sales_detail_range      (064) — tab_number only
--   venue_counter_sales_range       (064) — station filter only (no tab_number output)
--   venue_waiter_ledger_range       (064) — station filter only (no tab_number output)

BEGIN;

-- ── 1. counter_sales_detail ──────────────────────────────────────────────────

DROP FUNCTION IF EXISTS public.counter_sales_detail(uuid, date);

CREATE FUNCTION public.counter_sales_detail(
  p_restaurant_id uuid,
  p_business_day  date
)
RETURNS TABLE (
  tab_number integer,
  drink_name text,
  qty        integer,
  unit_price integer,
  line_total numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_is_bar_device boolean;
  v_is_owner      boolean;
BEGIN
  v_is_bar_device := COALESCE(
    public.current_device_restaurant() = p_restaurant_id
    AND EXISTS (
      SELECT 1 FROM public.devices d
      WHERE  d.auth_user_id = auth.uid()
        AND  d.station_type IN ('bar', 'all')
        AND  d.revoked_at   IS NULL
    ),
    false
  );

  v_is_owner := public.owns_restaurant(p_restaurant_id);

  IF NOT v_is_bar_device AND NOT v_is_owner THEN
    RAISE EXCEPTION 'permission_denied';
  END IF;

  RETURN QUERY
    SELECT
      o.tab_number                      AS tab_number,
      oi.item_name                      AS drink_name,
      oi.quantity                       AS qty,
      oi.price                          AS unit_price,
      (oi.quantity * oi.price)::numeric AS line_total
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    WHERE o.restaurant_id  = p_restaurant_id
      AND o.business_day   = p_business_day
      AND o.source         = 'counter'
      AND o.status         IN ('ready', 'served')
      AND o.is_test        = false
      AND oi.station       IS DISTINCT FROM 'kitchen'
      AND oi.item_status   IS DISTINCT FROM 'voided'
    ORDER BY o.tab_number NULLS LAST, oi.item_name, oi.price;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.counter_sales_detail(uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.counter_sales_detail(uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.counter_sales_detail(uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.counter_sales_detail(uuid, date) TO authenticated;


-- ── 2. waiter_collection_detail_range ────────────────────────────────────────

DROP FUNCTION IF EXISTS public.waiter_collection_detail_range(uuid, uuid, date, date);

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
      o.tab_number                          AS tab_number,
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
      AND oi.station       IS DISTINCT FROM 'kitchen'
      AND oi.item_status   IS DISTINCT FROM 'voided'
    ORDER BY o.business_day DESC, o.tab_number NULLS LAST, oi.item_name, oi.price;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail_range(uuid, uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail_range(uuid, uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail_range(uuid, uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.waiter_collection_detail_range(uuid, uuid, date, date) TO authenticated;


-- ── 3. counter_sales_detail_range ────────────────────────────────────────────

DROP FUNCTION IF EXISTS public.counter_sales_detail_range(uuid, date, date);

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
      o.tab_number                          AS tab_number,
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
    ORDER BY o.business_day DESC, o.tab_number NULLS LAST, oi.item_name, oi.price;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.counter_sales_detail_range(uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.counter_sales_detail_range(uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.counter_sales_detail_range(uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.counter_sales_detail_range(uuid, date, date) TO authenticated;


-- ── 4. venue_counter_sales_range ─────────────────────────────────────────────
-- Station filter only — no tab_number in the output.

DROP FUNCTION IF EXISTS public.venue_counter_sales_range(uuid, date, date);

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
      AND oi.station       IS DISTINCT FROM 'kitchen'
      AND oi.item_status   IS DISTINCT FROM 'voided'
    GROUP BY o.business_day
    ORDER BY o.business_day DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_counter_sales_range(uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_counter_sales_range(uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_counter_sales_range(uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_counter_sales_range(uuid, date, date) TO authenticated;


-- ── 5. venue_waiter_ledger_range ─────────────────────────────────────────────
-- Station filter only — no tab_number in the output.

DROP FUNCTION IF EXISTS public.venue_waiter_ledger_range(uuid, date, date);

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
      AND oi.station       IS DISTINCT FROM 'kitchen'
      AND oi.item_status   IS DISTINCT FROM 'voided'
    GROUP BY o.collected_by, s.name
    ORDER BY sum(oi.price * oi.quantity) DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger_range(uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger_range(uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger_range(uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_waiter_ledger_range(uuid, date, date) TO authenticated;

COMMIT;
