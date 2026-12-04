-- MIGRATION 050: test_orders
-- Adds is_test flag to orders so venues can mark demonstration or erroneous
-- orders and exclude them from every revenue figure.
--
-- Security model:
--   set_order_test verifies the caller is the restaurant's owner (via
--   restaurants.owner_id) OR a manager-role staff member at that restaurant.
--   Waiters are explicitly refused. No RLS update path exists for is_test,
--   so a waiter cannot clear their own order from the figures.
--
-- test_marked_by stores auth.uid() at mark time. Deliberately no FK — five
-- FK constraints already block staff deletion; we are not adding a sixth.

BEGIN;

-- ── Schema ────────────────────────────────────────────────────────────────────

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS is_test         boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS test_marked_by  uuid,
  ADD COLUMN IF NOT EXISTS test_marked_at  timestamptz;

-- Partial index used by analytics queries to skip test orders cheaply.
CREATE INDEX IF NOT EXISTS orders_real_by_day
  ON public.orders (restaurant_id, business_day)
  WHERE is_test = false;

-- ── set_order_test ─────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.set_order_test(
  p_order_id uuid,
  p_is_test  boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_restaurant_id uuid;
  v_caller_id     uuid;
  v_is_owner      boolean;
  v_is_manager    boolean;
BEGIN
  v_caller_id := auth.uid();

  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'set_order_test: not authenticated';
  END IF;

  -- Resolve the order's restaurant and confirm it exists.
  SELECT restaurant_id
  INTO   v_restaurant_id
  FROM   public.orders
  WHERE  id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'set_order_test: order not found';
  END IF;

  -- Is caller the owner of that restaurant?
  SELECT EXISTS (
    SELECT 1 FROM public.restaurants
    WHERE id = v_restaurant_id
      AND owner_id = v_caller_id
  ) INTO v_is_owner;

  -- Is caller a manager at that restaurant?
  SELECT EXISTS (
    SELECT 1 FROM public.staff
    WHERE id            = v_caller_id
      AND restaurant_id = v_restaurant_id
      AND role          = 'manager'
      AND removed_at IS NULL
  ) INTO v_is_manager;

  IF NOT v_is_owner AND NOT v_is_manager THEN
    RAISE EXCEPTION 'set_order_test: permission denied — owner or manager required';
  END IF;

  UPDATE public.orders
  SET
    is_test        = p_is_test,
    test_marked_by = CASE WHEN p_is_test THEN v_caller_id ELSE NULL END,
    test_marked_at = CASE WHEN p_is_test THEN now()       ELSE NULL END
  WHERE id = p_order_id;
END;
$$;

-- Close the function: browser-callable (authenticated only), not anon.
REVOKE EXECUTE ON FUNCTION public.set_order_test(uuid, boolean) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.set_order_test(uuid, boolean) FROM anon;
REVOKE EXECUTE ON FUNCTION public.set_order_test(uuid, boolean) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.set_order_test(uuid, boolean) TO authenticated;

COMMIT;
