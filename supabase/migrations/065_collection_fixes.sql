-- 065_collection_fixes.sql
--
-- 1. mark_order_collected: allow collection when status is 'served' as well as
--    'ready'. A waiter may tap "Mark served" on their screen before the barman
--    records collection; collected_at IS NULL is what actually guards the debt.
--
-- 2. waiter_collection_detail: add ord_id (uuid) and collected_at (timestamptz)
--    to the output so the bar screen can group items by order and display the
--    collection time for each one. Sort order changed to collected_at first.

-- ── 1. mark_order_collected ──────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.mark_order_collected(
  p_order_id  uuid,
  p_waiter_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_device_restaurant_id uuid;
  v_station_type         text;
  v_is_bar_device        boolean;
  v_is_owner             boolean;
  v_restaurant_id        uuid;
  v_order_status         text;
  v_collected_at         timestamptz;
  v_handled_by           uuid;
  v_collected_by         uuid;
BEGIN
  -- Try bar device path first. The owner has no device row; FOUND stays false.
  SELECT d.restaurant_id, d.station_type
  INTO   v_device_restaurant_id, v_station_type
  FROM   public.devices d
  WHERE  d.auth_user_id = auth.uid()
    AND  d.revoked_at IS NULL;

  -- station_type has a NOT NULL CHECK constraint (migration 032), but guarding
  -- IS NULL explicitly: NULL NOT IN ('bar','all') evaluates to NULL, not TRUE.
  v_is_bar_device := FOUND
    AND v_station_type IS NOT NULL
    AND v_station_type IN ('bar', 'all');

  SELECT o.restaurant_id, o.status, o.collected_at, o.handled_by
  INTO   v_restaurant_id, v_order_status, v_collected_at, v_handled_by
  FROM   public.orders o
  WHERE  o.id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;

  -- Permission: bar device at this venue, or owner as fallback.
  -- Owner path exists for emergencies — tablet dead, wifi dropped; the ledger
  -- must not stop recording for the rest of the night.
  -- A bar device at the wrong venue still gets wrong_venue, not not_a_bar_device.
  v_is_owner := public.owns_restaurant(v_restaurant_id);

  IF v_is_bar_device THEN
    IF v_device_restaurant_id IS DISTINCT FROM v_restaurant_id THEN
      RAISE EXCEPTION 'wrong_venue';
    END IF;
  ELSIF NOT v_is_owner THEN
    RAISE EXCEPTION 'not_a_bar_device';
  END IF;

  -- Allow collection when status is 'ready' OR 'served': a waiter may tap
  -- "Mark served" before the barman records collection. The debt survives either
  -- way; collected_at IS NULL is the actual guard.
  IF v_order_status NOT IN ('ready', 'served') THEN
    RAISE EXCEPTION 'order_not_ready';
  END IF;

  IF v_collected_at IS NOT NULL THEN
    RAISE EXCEPTION 'already_collected';
  END IF;

  -- p_waiter_id wins over handled_by. The barman watched the bottle leave the
  -- counter; the person who physically took it is not always the person who
  -- typed the order. For customer phone orders (handled_by is null) the barman
  -- must pass p_waiter_id or the function refuses with no_waiter_identified.
  v_collected_by := COALESCE(p_waiter_id, v_handled_by);

  IF v_collected_by IS NULL THEN
    RAISE EXCEPTION 'no_waiter_identified';
  END IF;

  UPDATE public.orders
  SET collected_at        = now(),
      collected_by        = v_collected_by,
      collected_marked_by = auth.uid()
  WHERE id = p_order_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.mark_order_collected(uuid, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.mark_order_collected(uuid, uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.mark_order_collected(uuid, uuid) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.mark_order_collected(uuid, uuid) TO authenticated;


-- ── 2. waiter_collection_detail ──────────────────────────────────────────────
-- New columns:
--   ord_id       uuid          — order identifier; client groups items by this.
--   collected_at timestamptz   — when the barman recorded the collection.
-- Sort order: collected_at first so items arrive in chronological order.
--
-- Note on PL/pgSQL variable naming: RETURNS TABLE column names become plpgsql
-- variables. 'ord_id' avoids clash with order_items.order_id in the JOIN; both
-- are qualified in the SELECT body (o.id, oi.order_id) so there is no ambiguity.

DROP FUNCTION IF EXISTS public.waiter_collection_detail(uuid, uuid, date);

CREATE OR REPLACE FUNCTION public.waiter_collection_detail(
  p_restaurant_id uuid,
  p_waiter_id     uuid,
  p_business_day  date
)
RETURNS TABLE (
  ord_id       uuid,
  collected_at timestamptz,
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
      o.id                                     AS ord_id,
      o.collected_at                           AS collected_at,
      o.tab_number                             AS tab_number,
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
    ORDER BY o.collected_at, o.tab_number NULLS LAST, oi.item_name, oi.price;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) TO authenticated;
