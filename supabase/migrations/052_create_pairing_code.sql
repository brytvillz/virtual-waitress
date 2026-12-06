-- ============================================================
-- MIGRATION 052: Server-side pairing code generation
--
-- ROOT CAUSE
-- idx_one_pending_code_per_restaurant is a partial unique index on
-- (restaurant_id) WHERE used_at IS NULL. It does not exclude expired
-- rows, so a code that expires without being paired occupies the slot
-- permanently and blocks new code generation with a misleading 23505.
-- Fixing the index predicate to include expires_at > now() is not
-- possible — now() is STABLE, not IMMUTABLE, and PostgreSQL requires
-- index predicates to be IMMUTABLE.
--
-- FIX
-- create_pairing_code(p_restaurant_id):
--   1. Verifies the caller may do this (same condition as the policies).
--   2. Deletes any expired-but-unused codes, freeing the index slot.
--   3. Raises a distinct error if a live unused code still exists.
--   4. Generates an unambiguous 6-char code server-side and inserts it.
--
-- The index is left intact — it still prevents double-clicks, and with
-- step 2 above, stale rows never reach it.
--
-- Alphabet: uppercase A-Z minus I, L, O; digits 2-9 minus 0, 1.
-- Excludes every glyph a bartender might confuse reading off a screen.
-- 31^6 ≈ 887 million combinations.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.create_pairing_code(p_restaurant_id uuid)
RETURNS TABLE(code text, expires_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_chars  text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code   text := '';
  v_expiry timestamptz;
  v_i      int;
BEGIN
  -- 1. Permission check: identical condition to manager_insert_pairing_codes.
  IF NOT (
    NOT public.is_any_device()
    AND (
      public.owns_restaurant(p_restaurant_id)
      OR (
        p_restaurant_id = public.current_staff_restaurant()
        AND public.current_staff_role() = 'manager'
      )
    )
  ) THEN
    RAISE EXCEPTION 'permission_denied' USING ERRCODE = '42501';
  END IF;

  -- 2. Delete expired-but-unused codes so they cannot block the unique index.
  DELETE FROM public.device_pairing_codes
  WHERE restaurant_id = p_restaurant_id
    AND used_at IS NULL
    AND expires_at <= now();

  -- 3. If a live (non-expired, unused) code exists, raise a distinct error.
  --    The UI checks for 'active_code_exists' by message to show the right copy.
  IF EXISTS (
    SELECT 1 FROM public.device_pairing_codes
    WHERE restaurant_id = p_restaurant_id
      AND used_at IS NULL
      AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'active_code_exists';
  END IF;

  -- 4. Generate a 6-char code and insert it.
  FOR v_i IN 1..6 LOOP
    v_code := v_code || substr(v_chars, (floor(random() * length(v_chars)))::int + 1, 1);
  END LOOP;

  v_expiry := now() + INTERVAL '10 minutes';

  INSERT INTO public.device_pairing_codes (restaurant_id, code, expires_at)
  VALUES (p_restaurant_id, v_code, v_expiry);

  RETURN QUERY SELECT v_code, v_expiry;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_pairing_code(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.create_pairing_code(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.create_pairing_code(uuid) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.create_pairing_code(uuid) TO authenticated;

COMMIT;
