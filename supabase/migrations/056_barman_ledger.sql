-- ============================================================
-- MIGRATION 056: Barman's ledger
--
-- SCHEMA CHANGES
-- 1. orders: add collected_at timestamptz, collected_by uuid,
--    collected_marked_by uuid.
--      collected_by         — the waiter who owes (the debtor)
--      collected_marked_by  — who tapped the screen (the witness)
--    No FK on either column — matching test_marked_by precedent
--    in migration 050. Five FK constraints already block staff
--    deletion; a sixth would prevent removing a waiter who still
--    appears in the ledger.
--
-- FUNCTIONS
-- 1. mark_order_collected(p_order_id, p_waiter_id DEFAULT NULL)
--    SECURITY DEFINER. Bar device at that venue, or owner as
--    fallback (tablet dead, wifi dropped — the ledger must not
--    stop recording). collected_by = the waiter who owes;
--    collected_marked_by = auth.uid() of whoever tapped the screen.
--
-- 2. venue_waiter_ledger(p_restaurant_id, p_business_day)
--    STABLE, SECURITY DEFINER. Bar device or owner.
--    One row per waiter: bottles collected + total owed for bar items.
--    Unclassified (station IS NULL) items are excluded — not guessed.
--
-- 3. waiter_collection_detail(p_restaurant_id, p_waiter_id, p_business_day)
--    STABLE, SECURITY DEFINER. Bar device or owner.
--    One row per collected bar item: tab_number (first, ordered by it),
--    drink name, qty, unit price, line total. Drill-down from the ledger.
--    collected_marked_by is not exposed here — it is for the record only.
--
-- 4. venue_ledger_unclassified(p_restaurant_id, p_business_day)
--    STABLE, SECURITY DEFINER. Bar device or owner.
--    Items on collected non-test orders where station IS NULL:
--    item name, bottles, and the monetary value missing from the ledger.
--    Returned so the caller can warn: "X items not classified, Y bottles,
--    not included in the total."
-- ============================================================

BEGIN;

-- ── 1. orders: collected_at, collected_by, collected_marked_by ────────────────

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS collected_at         timestamptz,
  ADD COLUMN IF NOT EXISTS collected_by         uuid,
  ADD COLUMN IF NOT EXISTS collected_marked_by  uuid;

-- collected_by:        the waiter who owes for the collection (the debtor).
-- collected_marked_by: the user who tapped the screen to record it (the witness).
-- Both have no FK — matching test_marked_by in migration 050.
COMMENT ON COLUMN public.orders.collected_by        IS 'The waiter who owes for this collection (the debtor). Set by mark_order_collected.';
COMMENT ON COLUMN public.orders.collected_marked_by IS 'The user who tapped the screen to record the collection (the witness). Set to auth.uid() at collection time.';

CREATE INDEX IF NOT EXISTS orders_collected_by_day
  ON public.orders (restaurant_id, business_day)
  WHERE collected_at IS NOT NULL;

-- ── 2. mark_order_collected ───────────────────────────────────────────────────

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

  IF v_order_status != 'ready' THEN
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

-- ── 3. venue_waiter_ledger ────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.venue_waiter_ledger(
  p_restaurant_id uuid,
  p_business_day  date
)
RETURNS TABLE (waiter_name text, bottles bigint, total_owed numeric)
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
      COALESCE(s.name, o.collected_by::text)   AS waiter_name,
      -- sum(quantity), not count(rows): one order_items row for 3 beers has
      -- quantity=3; count(oi.id) would report 1. The barman counts bottles
      -- off his shelf, not dockets.
      sum(oi.quantity)::bigint                 AS bottles,
      -- Snapshot pricing: uses oi.price (stamped at order time), not the
      -- current menu price. The night settles on what it was that night —
      -- a price change after ordering does not rewrite the ledger.
      sum(oi.price * oi.quantity)::numeric     AS total_owed
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    LEFT  JOIN public.staff  s  ON s.id = o.collected_by
    WHERE o.restaurant_id              = p_restaurant_id
      AND o.business_day               = p_business_day
      AND o.collected_at               IS NOT NULL
      AND o.is_test                    = false
      -- Unclassified items (station IS NULL) are excluded, not guessed.
      -- Use venue_ledger_unclassified to see what's missing.
      AND oi.station                   = 'bar'
      -- void_requested items STAY. The drink left the counter and the barman
      -- is owed until a manager approves the void — not before.
      -- item_status is NOT NULL DEFAULT 'sent' (migration 018), but IS DISTINCT
      -- FROM is correct practice: NULL is treated as "include the row".
      AND oi.item_status               IS DISTINCT FROM 'voided'
    GROUP BY o.collected_by, s.name
    ORDER BY sum(oi.price * oi.quantity) DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) TO authenticated;

-- ── 4. waiter_collection_detail ──────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.waiter_collection_detail(
  p_restaurant_id uuid,
  p_waiter_id     uuid,
  p_business_day  date
)
-- tab_number is first so a disputed line can be traced back to the table.
-- qty, not quantity: RETURNS TABLE promotes column names as PL/pgSQL variables;
-- 'quantity' would conflict with order_items.quantity in the query body
-- (error 42702, ambiguous reference).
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
      AND oi.station                   = 'bar'
      AND oi.item_status               IS DISTINCT FROM 'voided'
    ORDER BY o.table_number NULLS LAST, oi.item_name, oi.price;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.waiter_collection_detail(uuid, uuid, date) TO authenticated;

-- ── 5. venue_ledger_unclassified ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.venue_ledger_unclassified(
  p_restaurant_id uuid,
  p_business_day  date
)
-- Items on collected non-test orders where station IS NULL.
-- Returned so the caller can display a warning alongside the ledger total:
-- "N items not classified, X bottles, not included in total."
RETURNS TABLE (
  drink_name    text,
  bottles       bigint,
  missing_value numeric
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
      oi.item_name                           AS drink_name,
      sum(oi.quantity)::bigint               AS bottles,
      sum(oi.price * oi.quantity)::numeric   AS missing_value
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    WHERE o.restaurant_id  = p_restaurant_id
      AND o.business_day   = p_business_day
      AND o.collected_at   IS NOT NULL
      AND o.is_test        = false
      AND oi.station       IS NULL
      AND oi.item_status   IS DISTINCT FROM 'voided'
    GROUP BY oi.item_name
    ORDER BY sum(oi.quantity) DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_ledger_unclassified(uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_ledger_unclassified(uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_ledger_unclassified(uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_ledger_unclassified(uuid, date) TO authenticated;

COMMIT;
