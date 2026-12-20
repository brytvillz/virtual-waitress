-- 037: Close the unscoped order INSERT hole.
--
-- "Anyone can place an order" (TO public, WITH CHECK status='pending') allowed
-- any caller -- anon or authenticated -- to insert an order against any
-- restaurant_id on the platform, because PostgreSQL ORs permissive policies
-- and this one had no restaurant-level scope. The correctly-scoped
-- anon_insert_orders policy was always present but never reached.
--
-- Fix: drop the broad policy; add a scoped device policy to replace the
-- only legitimate use case it was covering (paired-device counter entry).

-- Deliberate exception to the rule against editing applied migrations,
-- agreed with the owner. "Anyone can place an order" was created by hand in
-- the dashboard and never existed in the repository. Migration 037 already
-- ran on production and dropped it. Adding IF EXISTS changes nothing about
-- what 037 did on production, but without it the chain can never rebuild
-- the database from scratch.
DROP POLICY IF EXISTS "Anyone can place an order" ON public.orders;

CREATE POLICY "device_insert_orders"
  ON public.orders
  FOR INSERT
  TO authenticated
  WITH CHECK (
    is_active_device()
    AND restaurant_id = current_device_restaurant()
    AND status = 'pending'
  );
