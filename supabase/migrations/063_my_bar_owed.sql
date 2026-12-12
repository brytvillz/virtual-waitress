-- ============================================================
-- MIGRATION 063: my_bar_owed
--
-- Returns the calling waiter's own bar-collection line for a
-- business day: total items and total amount owed to the bar.
--
-- Permission: any authenticated staff member at the restaurant.
-- Does NOT widen venue_waiter_ledger (which remains bar-device
-- or owner only). This function returns only the caller's own
-- collected_by row, so there is nothing to protect from them.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.my_bar_owed(
  p_restaurant_id uuid,
  p_business_day  date
)
RETURNS TABLE (
  bottles    bigint,
  total_owed numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.staff
    WHERE id = auth.uid()
      AND restaurant_id = p_restaurant_id
  ) THEN
    RAISE EXCEPTION 'permission_denied';
  END IF;

  RETURN QUERY
    SELECT
      COALESCE(sum(oi.quantity), 0)::bigint              AS bottles,
      COALESCE(sum(oi.price * oi.quantity), 0)::numeric  AS total_owed
    FROM  public.orders     o
    JOIN  public.order_items oi ON oi.order_id = o.id
    WHERE o.restaurant_id  = p_restaurant_id
      AND o.business_day   = p_business_day
      AND o.collected_by   = auth.uid()
      AND o.collected_at   IS NOT NULL
      AND o.is_test        = false
      AND oi.station       IS DISTINCT FROM 'kitchen'
      AND oi.item_status   IS DISTINCT FROM 'voided';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.my_bar_owed(uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.my_bar_owed(uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.my_bar_owed(uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.my_bar_owed(uuid, date) TO authenticated;

COMMIT;
