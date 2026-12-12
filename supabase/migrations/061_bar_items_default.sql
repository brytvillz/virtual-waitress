-- ============================================================
-- MIGRATION 061: treat NULL station as bar in all ledger reads
--
-- Previously: oi.station = 'bar' — unclassified items excluded.
-- New rule:   oi.station IS DISTINCT FROM 'kitchen' — unclassified
--             items count as bar. No owner needs to classify their
--             menu before the ledger counts anything.
--
-- Both columns have CHECK (station IN ('bar', 'kitchen')) from
-- migration 018, so the only possible values are 'bar', 'kitchen',
-- and NULL. No new constraint needed.
--
-- venue_ledger_unclassified is dropped: with NULL = bar there is no
-- third category, so the function always returns empty. Dead code.
--
-- Functions changed:
--   venue_waiter_ledger(uuid, date)       — CREATE OR REPLACE
--   waiter_collection_detail(uuid,uuid,date) — CREATE OR REPLACE
--   venue_counter_sales(uuid, date)       — CREATE OR REPLACE
--   venue_ledger_unclassified(uuid, date) — DROP
-- ============================================================

BEGIN;

-- ── venue_waiter_ledger ───────────────────────────────────────────────────────
-- Replaces the version from migration 057 (which added collected_by_id).
-- Signature unchanged; CREATE OR REPLACE is safe.

CREATE OR REPLACE FUNCTION public.venue_waiter_ledger(
  p_restaurant_id uuid,
  p_business_day  date
)
RETURNS TABLE (
  collected_by_id uuid,
  waiter_name     text,
  bottles         bigint,
  total_owed      numeric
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
      o.collected_by                           AS collected_by_id,
      COALESCE(s.name, o.collected_by::text)   AS waiter_name,
      sum(oi.quantity)::bigint                 AS bottles,
      sum(oi.price * oi.quantity)::numeric     AS total_owed
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    LEFT  JOIN public.staff  s  ON s.id = o.collected_by
    WHERE o.restaurant_id              = p_restaurant_id
      AND o.business_day               = p_business_day
      AND o.collected_at               IS NOT NULL
      AND o.is_test                    = false
      AND oi.station                   IS DISTINCT FROM 'kitchen'
      AND oi.item_status               IS DISTINCT FROM 'voided'
    GROUP BY o.collected_by, s.name
    ORDER BY sum(oi.price * oi.quantity) DESC;
END;
$$;

-- Grants preserved by CREATE OR REPLACE; stated explicitly for clarity.
REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) TO authenticated;

-- ── waiter_collection_detail ──────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.waiter_collection_detail(
  p_restaurant_id uuid,
  p_waiter_id     uuid,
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
      o.table_number                           AS tab_number,
      oi.item_name                             AS drink_name,
      oi.quantity                              AS qty,
      oi.price                                 AS unit_price,
      (oi.quantity * oi.price)::numeric        AS line_total
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    WHERE o.restaurant_id              = p_restaurant_id
      AND o.business_day               = p_business_day
      AND o.collected_at               IS NOT NULL
      AND o.collected_by               = p_waiter_id
      AND o.is_test                    = false
      AND oi.station                   IS DISTINCT FROM 'kitchen'
      AND oi.item_status               IS DISTINCT FROM 'voided'
    ORDER BY o.table_number NULLS LAST, oi.item_name, oi.price;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) TO authenticated;

-- ── venue_counter_sales ───────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.venue_counter_sales(
  p_restaurant_id uuid,
  p_business_day  date
)
RETURNS TABLE (
  bottles bigint,
  total   numeric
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
      COALESCE(sum(oi.quantity), 0)::bigint              AS bottles,
      COALESCE(sum(oi.price * oi.quantity), 0)::numeric  AS total
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    WHERE o.restaurant_id  = p_restaurant_id
      AND o.business_day   = p_business_day
      AND o.source         = 'counter'
      AND o.status         IN ('ready', 'served')
      AND o.is_test        = false
      AND oi.station       IS DISTINCT FROM 'kitchen'
      AND oi.item_status   IS DISTINCT FROM 'voided';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_counter_sales(uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_counter_sales(uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_counter_sales(uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_counter_sales(uuid, date) TO authenticated;

-- ── venue_ledger_unclassified — DROP ──────────────────────────────────────────
-- With NULL = bar there are only two categories (bar and kitchen).
-- Nothing is unclassified; function always returned empty. Remove it.

DROP FUNCTION IF EXISTS public.venue_ledger_unclassified(uuid, date);

COMMIT;
