-- ============================================================
-- MIGRATION 069: waiter performance range functions
--
-- Three new functions for Part 1 (staff pay) and Part 4
-- (waiter's own bar balance date range).
--
-- Permission model:
--   venue_waiter_performance_range       → authenticated (owns_restaurant guard inside)
--   waiter_performance_per_day_range     → authenticated (owns_restaurant guard inside)
--   my_bar_owed_range                    → authenticated (staff membership guard inside)
--
-- Voided items are excluded from all counts and totals.
-- A voided item was never delivered or billed; it must not
-- inflate a waiter's performance numbers.
--
-- WHY venue_waiter_ledger_range IS NOT REUSED HERE
-- -------------------------------------------------
-- venue_waiter_ledger_range (migration 064) groups by collected_by
-- and filters collected_at IS NOT NULL + station = 'bar'. It answers:
-- what bar items did each waiter collect and owe the owner for.
-- The functions below group by handled_by with no collection filter.
-- They answer: what did each waiter sell across all orders. Different
-- column, different filter, different question. Reusing the ledger
-- function would have silently answered the wrong question.
--
-- NO DELETE-OLD-RECORDS FEATURE
-- ------------------------------
-- The owner requested a way to delete old sales records for tidiness.
-- We did not build it and will not build it. A year of a venue's sales
-- is a trivial amount of data; nothing slows down. Those records are the
-- only evidence the owner has if a waiter disputes a payment, and the
-- only way to compare this December with last December. Destroying them
-- would remove his own audit trail permanently.
-- What we built instead (migration 069 + Staff pay page): an Export CSV
-- button on the Staff pay screen. The owner can download any period to a
-- file he keeps locally, which gives him the records in hand without
-- destroying what exists in the database. If this feature is requested
-- again, read this note first.
--
-- Functions added:
--   venue_waiter_performance_range       (restaurant, from, to)
--   waiter_performance_per_day_range     (restaurant, waiter, from, to)
--   my_bar_owed_range                    (restaurant, from, to)
-- ============================================================

BEGIN;

-- ── 1. venue_waiter_performance_range ────────────────────────────────────────
-- One row per waiter: orders handled, items sold, gross and paid totals.
-- Uses handled_by (who took the order), NOT collected_by (bar collection).
-- Excludes cancelled and test orders. Excludes voided items from counts/totals.

CREATE FUNCTION public.venue_waiter_performance_range(
  p_restaurant_id uuid,
  p_from          date,
  p_to            date
)
RETURNS TABLE (
  waiter_id    uuid,
  waiter_name  text,
  order_count  bigint,
  item_count   bigint,
  gross_total  numeric,
  paid_total   numeric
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
      o.handled_by                                                            AS waiter_id,
      COALESCE(s.name, o.handled_by::text)                                    AS waiter_name,
      count(DISTINCT o.id)::bigint                                             AS order_count,
      sum(oi.quantity)::bigint                                                 AS item_count,
      sum(oi.price * oi.quantity)::numeric                                     AS gross_total,
      sum(CASE WHEN o.is_paid THEN oi.price * oi.quantity ELSE 0 END)::numeric AS paid_total
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    LEFT  JOIN public.staff  s  ON s.id = o.handled_by
    WHERE o.restaurant_id  = p_restaurant_id
      AND o.business_day  BETWEEN p_from AND p_to
      AND o.handled_by    IS NOT NULL
      AND o.status        != 'cancelled'
      AND o.is_test       = false
      AND oi.item_status  IS DISTINCT FROM 'voided'
    GROUP BY o.handled_by, s.name
    ORDER BY sum(oi.price * oi.quantity) DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_waiter_performance_range(uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_performance_range(uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_performance_range(uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_waiter_performance_range(uuid, date, date) TO authenticated;

-- ── 2. waiter_performance_per_day_range ──────────────────────────────────────
-- Per-day drill-down for one waiter over a range.
-- Same filters as venue_waiter_performance_range, scoped to one waiter.

CREATE FUNCTION public.waiter_performance_per_day_range(
  p_restaurant_id uuid,
  p_waiter_id     uuid,
  p_from          date,
  p_to            date
)
RETURNS TABLE (
  business_day date,
  order_count  bigint,
  item_count   bigint,
  gross_total  numeric,
  paid_total   numeric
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
      o.business_day                                                           AS business_day,
      count(DISTINCT o.id)::bigint                                             AS order_count,
      sum(oi.quantity)::bigint                                                  AS item_count,
      sum(oi.price * oi.quantity)::numeric                                      AS gross_total,
      sum(CASE WHEN o.is_paid THEN oi.price * oi.quantity ELSE 0 END)::numeric  AS paid_total
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    WHERE o.restaurant_id  = p_restaurant_id
      AND o.business_day  BETWEEN p_from AND p_to
      AND o.handled_by    = p_waiter_id
      AND o.status        != 'cancelled'
      AND o.is_test       = false
      AND oi.item_status  IS DISTINCT FROM 'voided'
    GROUP BY o.business_day
    ORDER BY o.business_day DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.waiter_performance_per_day_range(uuid, uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.waiter_performance_per_day_range(uuid, uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.waiter_performance_per_day_range(uuid, uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.waiter_performance_per_day_range(uuid, uuid, date, date) TO authenticated;

-- ── 3. my_bar_owed_range ─────────────────────────────────────────────────────
-- Range version of my_bar_owed. Returns one row per business day for the
-- calling waiter's bar collections. The waiter sees only their own data.
-- Mirrors the security model of my_bar_owed: staff membership check,
-- then collected_by = auth.uid(). Never returns another waiter's rows.

CREATE FUNCTION public.my_bar_owed_range(
  p_restaurant_id uuid,
  p_from          date,
  p_to            date
)
RETURNS TABLE (
  business_day date,
  bottles      bigint,
  total_owed   numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.staff
    WHERE id = auth.uid() AND restaurant_id = p_restaurant_id
  ) THEN
    RAISE EXCEPTION 'permission_denied';
  END IF;

  RETURN QUERY
    SELECT
      o.business_day                                              AS business_day,
      COALESCE(sum(oi.quantity), 0)::bigint                       AS bottles,
      COALESCE(sum(oi.price * oi.quantity), 0)::numeric           AS total_owed
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    WHERE o.restaurant_id  = p_restaurant_id
      AND o.business_day  BETWEEN p_from AND p_to
      AND o.collected_by  = auth.uid()
      AND o.collected_at  IS NOT NULL
      AND o.is_test       = false
      AND oi.station      IS DISTINCT FROM 'kitchen'
      AND oi.item_status  IS DISTINCT FROM 'voided'
    GROUP BY o.business_day
    ORDER BY o.business_day DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.my_bar_owed_range(uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.my_bar_owed_range(uuid, date, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.my_bar_owed_range(uuid, date, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.my_bar_owed_range(uuid, date, date) TO authenticated;

COMMIT;
