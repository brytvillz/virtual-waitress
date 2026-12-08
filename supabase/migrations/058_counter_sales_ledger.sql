-- ============================================================
-- MIGRATION 058: venue_counter_sales
--
-- Returns the bar's own over-the-counter sales for a business day:
-- bottles and total for bar-station items on counter-source orders,
-- excluding test orders and voided items.
--
-- A counter sale is recorded when the barman marks the order ready
-- (status IN ('ready','served')). It is never routed through
-- mark_order_collected because there is no waiter to record —
-- the barman served the customer directly.
--
-- Permissions: same as venue_waiter_ledger — bar device at that venue
-- or the venue owner.
-- ============================================================

BEGIN;

CREATE FUNCTION public.venue_counter_sales(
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
      AND oi.station       = 'bar'
      AND oi.item_status   IS DISTINCT FROM 'voided';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_counter_sales(uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_counter_sales(uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_counter_sales(uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_counter_sales(uuid, date) TO authenticated;

COMMIT;
