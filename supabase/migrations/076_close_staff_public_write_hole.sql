-- 076: Close write hole on staff_public and order_items_for_device.
--
-- Confirmed on production on 20 December 2026.
--
-- staff_public has security_invoker = false, so writes through it run as the
-- view owner and bypass row level security on public.staff. The view is
-- automatically updatable and has no WITH CHECK OPTION, so its WHERE clause
-- does not restrict INSERT. Production grants INSERT, UPDATE and DELETE on it
-- to anon and authenticated, inherited from the project default privileges
-- when migration 010 created it. No migration ever granted those. An
-- anonymous caller holding the public key can insert a manager row into any
-- venue.
--
-- Only BarApp.tsx reads these two views, and devices are authenticated.
-- Nothing writes to either view. Revoking the write privileges breaks
-- nothing.
--
-- order_items_for_device is a join view and is therefore not insertable, but
-- it is tightened for the same reason: only authenticated SELECT is wanted.
--
-- The views themselves are not changed and security_invoker is not changed;
-- the device screens depend on the current behaviour.

BEGIN;

REVOKE ALL ON public.staff_public FROM anon;
REVOKE ALL ON public.staff_public FROM authenticated;
GRANT SELECT ON public.staff_public TO authenticated;

REVOKE ALL ON public.order_items_for_device FROM anon;
REVOKE ALL ON public.order_items_for_device FROM authenticated;
GRANT SELECT ON public.order_items_for_device TO authenticated;

COMMIT;
