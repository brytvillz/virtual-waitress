-- Migration 068 — allow bar device to insert counter orders as 'served'
--
-- device_insert_orders (migration 037) requires status = 'pending'. A counter
-- order inserted as 'served' triggers an RLS violation, which the client
-- received as a generic error. The fix widens the check to allow
-- status = 'served' when source = 'counter', so only direct bar sales gain
-- the ability. All other device inserts (waiter-placed, customer) must still
-- arrive as 'pending'.

BEGIN;

DROP POLICY "device_insert_orders" ON public.orders;

CREATE POLICY "device_insert_orders"
  ON public.orders
  FOR INSERT
  TO authenticated
  WITH CHECK (
    is_active_device()
    AND restaurant_id = current_device_restaurant()
    AND (
      status = 'pending'
      OR (status = 'served' AND source = 'counter')
    )
  );

COMMIT;
