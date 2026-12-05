-- ============================================================
-- MIGRATION 051: Let the owner manage their own station screens
--
-- ROOT CAUSE
-- device_pairing_codes and devices have only manager_* policies.
-- current_staff_role() / current_staff_restaurant() return NULL
-- for the owner (no staff row), so the owner is locked out of
-- every policy on those two tables.
--
-- FIX
-- 1. owns_restaurant(uuid) — SECURITY DEFINER helper that returns
--    true when the calling auth user is the owner of that restaurant.
-- 2. All four affected policies are rewritten to admit EITHER a
--    manager staff session OR the restaurant's owner, while keeping
--    the is_any_device() guard on both sides.
--
-- WHAT DOES NOT CHANGE
--   • device_read_own / device_update_own_heartbeat (010)   — untouched
--   • All device_* policies on orders, calls, assignments    — untouched
--   • The is_any_device() guard stays on every policy here   — required
--   • Manager access is strictly identical to before         — wider only
-- ============================================================

BEGIN;

-- ── 1. owns_restaurant(p_restaurant_id) ──────────────────────────────────────
--
-- Returns true when auth.uid() is the owner_id of that restaurant.
-- SECURITY DEFINER bypasses RLS on restaurants so the check works
-- regardless of which policies exist on that table.
-- search_path pinned to prevent schema-injection attacks.
-- Granted to authenticated only — anon and devices have no business
-- calling this, and PUBLIC is explicitly revoked to cover the Supabase
-- platform grant that cannot be suppressed via the Management API.

CREATE OR REPLACE FUNCTION public.owns_restaurant(p_restaurant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.restaurants r
    WHERE r.id = p_restaurant_id
      AND r.owner_id = auth.uid()
  );
$$;

REVOKE EXECUTE ON FUNCTION public.owns_restaurant(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.owns_restaurant(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.owns_restaurant(uuid) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.owns_restaurant(uuid) TO authenticated;


-- ── 2. device_pairing_codes policies ─────────────────────────────────────────
--
-- Before (from migration 010 + 011):
--   WITH CHECK / USING: restaurant_id = current_staff_restaurant()
--                       AND current_staff_role() = 'manager'
--                       AND NOT is_any_device()
--
-- After: OR branch admits the restaurant owner.
-- The owner must pass is_any_device() = false — an owner who somehow
-- has a devices row cannot use this path, same as before.

DROP POLICY IF EXISTS "manager_insert_pairing_codes" ON device_pairing_codes;
CREATE POLICY "manager_insert_pairing_codes" ON device_pairing_codes
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT public.is_any_device()
    AND (
      public.owns_restaurant(restaurant_id)
      OR (
        restaurant_id = public.current_staff_restaurant()
        AND public.current_staff_role() = 'manager'
      )
    )
  );

DROP POLICY IF EXISTS "manager_read_pairing_codes" ON device_pairing_codes;
CREATE POLICY "manager_read_pairing_codes" ON device_pairing_codes
  FOR SELECT TO authenticated
  USING (
    NOT public.is_any_device()
    AND (
      public.owns_restaurant(restaurant_id)
      OR (
        restaurant_id = public.current_staff_restaurant()
        AND public.current_staff_role() = 'manager'
      )
    )
  );


-- ── 3. devices policies ────────────────────────────────────────────────────────
--
-- Before (from migration 010 + 011):
--   USING / WITH CHECK: restaurant_id = current_staff_restaurant()
--                       AND current_staff_role() = 'manager'
--                       AND NOT is_any_device()
--
-- Insertion is done by the pair-device edge function (service role) —
-- no INSERT policy is needed here.
--
-- device_read_own and device_update_own_heartbeat are NOT touched;
-- those let a device read/heartbeat its own row and are correct.

DROP POLICY IF EXISTS "manager_read_devices" ON devices;
CREATE POLICY "manager_read_devices" ON devices
  FOR SELECT TO authenticated
  USING (
    NOT public.is_any_device()
    AND (
      public.owns_restaurant(restaurant_id)
      OR (
        restaurant_id = public.current_staff_restaurant()
        AND public.current_staff_role() = 'manager'
      )
    )
  );

DROP POLICY IF EXISTS "manager_update_devices" ON devices;
CREATE POLICY "manager_update_devices" ON devices
  FOR UPDATE TO authenticated
  USING (
    NOT public.is_any_device()
    AND (
      public.owns_restaurant(restaurant_id)
      OR (
        restaurant_id = public.current_staff_restaurant()
        AND public.current_staff_role() = 'manager'
      )
    )
  )
  WITH CHECK (
    NOT public.is_any_device()
    AND (
      public.owns_restaurant(restaurant_id)
      OR (
        restaurant_id = public.current_staff_restaurant()
        AND public.current_staff_role() = 'manager'
      )
    )
  );

COMMIT;
