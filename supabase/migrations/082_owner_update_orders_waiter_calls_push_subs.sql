-- ============================================================
-- MIGRATION 082: Owner access on secondary venues
--
-- ROOT CAUSE
-- Three tables have only staff-side policies for certain
-- commands. current_staff_restaurant() returns NULL for an
-- owner on any venue except their first (no staff row there),
-- so those commands silently deny the owner.
--
-- JUSTIFICATION
-- An owner ALREADY has UPDATE rights on orders at their first
-- venue, because they hold a manager staff row there.
-- Denying it at their other venues is an inconsistency, not a
-- security boundary. This restores parity. The scope is
-- strictly identical to what the existing owner_read_* policies
-- already grant: restaurant_id IN (SELECT id FROM restaurants
-- WHERE owner_id = auth.uid()), which is the same pattern used
-- throughout 001_multi_location.sql.
--
-- WHAT DOES NOT CHANGE
--   • All existing staff_* policies are untouched
--   • Device-side policies are untouched
--   • No policy is dropped or altered
--   • is_any_device() guard is included on write paths so a
--     device that somehow holds an owner JWT cannot write
--
-- SAFE TO RE-RUN: each policy is guarded by an IF NOT EXISTS
-- check in a DO block (PostgreSQL has no CREATE POLICY IF NOT
-- EXISTS syntax).
-- ============================================================

-- ── 1. orders UPDATE ─────────────────────────────────────────────────────────
--
-- Existing: staff_update_orders requires restaurant_id = current_staff_restaurant()
-- Gap: owner on a secondary venue → current_staff_restaurant() = NULL → denied
--
-- Effect on Ichiban (four secondary venues, PANDA orders frozen since 2 Dec):
-- After this migration the owner can advance order status and mark payment
-- on any of their venues, not just the first one.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'orders' AND policyname = 'owner_update_orders'
  ) THEN
    CREATE POLICY "owner_update_orders" ON public.orders
      FOR UPDATE TO authenticated
      USING (
        restaurant_id IN (
          SELECT id FROM public.restaurants WHERE owner_id = auth.uid()
        )
        AND NOT public.is_any_device()
      )
      WITH CHECK (
        restaurant_id IN (
          SELECT id FROM public.restaurants WHERE owner_id = auth.uid()
        )
        AND NOT public.is_any_device()
      );
  END IF;
END $$;


-- ── 2. waiter_calls UPDATE ───────────────────────────────────────────────────
--
-- Existing: staff_update_waiter_calls requires current_staff_restaurant()
-- Gap: owner on secondary venues cannot acknowledge calls via direct table path

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'waiter_calls' AND policyname = 'owner_update_waiter_calls'
  ) THEN
    CREATE POLICY "owner_update_waiter_calls" ON public.waiter_calls
      FOR UPDATE TO authenticated
      USING (
        restaurant_id IN (
          SELECT id FROM public.restaurants WHERE owner_id = auth.uid()
        )
        AND NOT public.is_any_device()
      )
      WITH CHECK (
        restaurant_id IN (
          SELECT id FROM public.restaurants WHERE owner_id = auth.uid()
        )
        AND NOT public.is_any_device()
      );
  END IF;
END $$;


-- ── 3. push_subscriptions ────────────────────────────────────────────────────
--
-- Existing: staff_read/insert/delete_push_subs all require current_staff_restaurant()
-- Gap: owner on secondary venue cannot register browser push notifications
--      (INSERT), read their own subscription (SELECT), or unsubscribe (DELETE)

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'push_subscriptions' AND policyname = 'owner_read_push_subs'
  ) THEN
    CREATE POLICY "owner_read_push_subs" ON public.push_subscriptions
      FOR SELECT TO authenticated
      USING (
        restaurant_id IN (
          SELECT id FROM public.restaurants WHERE owner_id = auth.uid()
        )
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'push_subscriptions' AND policyname = 'owner_insert_push_subs'
  ) THEN
    CREATE POLICY "owner_insert_push_subs" ON public.push_subscriptions
      FOR INSERT TO authenticated
      WITH CHECK (
        restaurant_id IN (
          SELECT id FROM public.restaurants WHERE owner_id = auth.uid()
        )
        AND NOT public.is_any_device()
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'push_subscriptions' AND policyname = 'owner_delete_push_subs'
  ) THEN
    CREATE POLICY "owner_delete_push_subs" ON public.push_subscriptions
      FOR DELETE TO authenticated
      USING (
        restaurant_id IN (
          SELECT id FROM public.restaurants WHERE owner_id = auth.uid()
        )
        AND NOT public.is_any_device()
      );
  END IF;
END $$;
