-- ============================================================
-- MIGRATION 057: Add collected_by_id to venue_waiter_ledger
--
-- The original function (056) omits the waiter's UUID from its
-- output. The UI needs it to call waiter_collection_detail when
-- a row is expanded. RETURNS TABLE column changes require a
-- DROP + CREATE; CREATE OR REPLACE would error with
-- "cannot change return type of existing function".
-- ============================================================

BEGIN;

DROP FUNCTION IF EXISTS public.venue_waiter_ledger(uuid, date);

CREATE FUNCTION public.venue_waiter_ledger(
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
      AND oi.station                   = 'bar'
      AND oi.item_status               IS DISTINCT FROM 'voided'
    GROUP BY o.collected_by, s.name
    ORDER BY sum(oi.price * oi.quantity) DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.venue_waiter_ledger(uuid, date) TO authenticated;

COMMIT;
