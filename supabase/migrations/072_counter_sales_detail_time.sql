-- MIGRATION 072: add ord_id + sale time to counter_sales_detail
-- counter_sales_detail previously returned no order id or timestamp.
-- This adds ord_id (uuid) and collected_at (the order's created_at) so the
-- bar screen can group items by order and show the sale time, the same way
-- waiter_collection_detail groups by order and shows the collection time.

DROP FUNCTION IF EXISTS public.counter_sales_detail(uuid, date);

CREATE FUNCTION public.counter_sales_detail(
  p_restaurant_id uuid,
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
      o.id                              AS ord_id,
      o.created_at                      AS collected_at,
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
    ORDER BY o.created_at, o.tab_number NULLS LAST, oi.item_name;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.counter_sales_detail(uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.counter_sales_detail(uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.counter_sales_detail(uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.counter_sales_detail(uuid, date) TO authenticated;
