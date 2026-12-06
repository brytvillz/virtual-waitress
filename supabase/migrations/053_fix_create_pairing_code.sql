-- ============================================================
-- MIGRATION 053: Fix ambiguous column references in create_pairing_code
--
-- PROBLEM
-- RETURNS TABLE(code text, expires_at timestamptz) promotes both names
-- into PL/pgSQL output variables. Every bare mention of `expires_at` or
-- `code` in the body is then ambiguous between those output variables
-- and the same-named columns on device_pairing_codes.
-- PostgreSQL raises 42702 on the first ambiguous reference it hits;
-- every occurrence after it is an identical latent bug.
--
-- FIX
-- 1. Keep output column names code / expires_at (client reads data.code).
-- 2. Rename the working timestamptz local from v_expiry to v_expires_at.
-- 3. Fully qualify every device_pairing_codes column reference with the
--    table name in all WHERE clauses and SELECT lists.
-- 4. The INSERT target-column list is exempt — PostgreSQL syntax does not
--    allow table qualification there, and those names are unambiguous in
--    that syntactic position.
-- 5. RETURN QUERY uses only the local variables (v_code, v_expires_at),
--    never bare column names.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.create_pairing_code(p_restaurant_id uuid)
RETURNS TABLE(code text, expires_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_chars      text        := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_code       text        := '';
  v_expires_at timestamptz;
  v_i          int;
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
  --    All column references fully qualified to avoid 42702.
  DELETE FROM public.device_pairing_codes
  WHERE device_pairing_codes.restaurant_id = p_restaurant_id
    AND device_pairing_codes.used_at       IS NULL
    AND device_pairing_codes.expires_at    <= now();

  -- 3. If a live (non-expired, unused) code exists, raise a distinct error.
  --    The UI checks for 'active_code_exists' by message to show the right copy.
  IF EXISTS (
    SELECT 1 FROM public.device_pairing_codes
    WHERE device_pairing_codes.restaurant_id = p_restaurant_id
      AND device_pairing_codes.used_at       IS NULL
      AND device_pairing_codes.expires_at    > now()
  ) THEN
    RAISE EXCEPTION 'active_code_exists';
  END IF;

  -- 4. Generate a 6-char code and insert it.
  FOR v_i IN 1..6 LOOP
    v_code := v_code || substr(v_chars, (floor(random() * length(v_chars)))::int + 1, 1);
  END LOOP;

  v_expires_at := now() + INTERVAL '10 minutes';

  -- INSERT target-column list (restaurant_id, code, expires_at) uses bare
  -- names — this is required PostgreSQL syntax; they are unambiguous here
  -- because the target list is always resolved against the table, never
  -- against PL/pgSQL variables.
  INSERT INTO public.device_pairing_codes (restaurant_id, code, expires_at)
  VALUES (p_restaurant_id, v_code, v_expires_at);

  -- Return using only local variables — no bare column names.
  RETURN QUERY SELECT v_code, v_expires_at;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_pairing_code(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.create_pairing_code(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.create_pairing_code(uuid) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.create_pairing_code(uuid) TO authenticated;

COMMIT;
