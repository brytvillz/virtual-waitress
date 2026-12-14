-- ============================================================
-- MIGRATION 070: ownership-scoped storage policies for menu-images
--
-- PROBLEM: the existing policies check only bucket_id = 'menu-images'.
-- Any authenticated user can overwrite or delete any image on the
-- platform. This migration replaces them with ownership-scoped ones.
--
-- PATH SHAPES (two existing, one new)
-- -----------------------------------
--   categories/{restaurantId}/{id}.jpg  → first segment = 'categories'
--                                          restaurant_id = second segment
--   {restaurantId}/{id}.jpg             → first segment = UUID
--                                          restaurant_id = first segment
--   venue/{restaurantId}/{id}.jpg       → first segment = 'venue'   (NEW)
--                                          restaurant_id = second segment
--
-- A UUID-pattern regex guard prevents a bad ::uuid cast on unknown paths;
-- non-matching paths return NULL, causing the ownership check to deny.
--
-- WHO MAY WRITE
-- -------------
-- The restaurant owner (restaurants.owner_id = auth.uid()) or any
-- manager on that restaurant's staff. Both roles can edit the menu
-- from the admin dashboard.
--
-- PUBLIC READ
-- -----------
-- Unchanged. The customer menu must be readable without authentication.
--
-- WHAT THIS MIGRATION DOES
-- ------------------------
-- 1. Drops all existing policies on storage.objects for menu-images,
--    including the two duplicate SELECT policies, by name via pg_policies.
-- 2. Creates two helper functions in public.
-- 3. Creates four replacement policies: one SELECT, one INSERT,
--    one UPDATE, one DELETE.
-- ============================================================

BEGIN;

-- ── 1. Drop all existing menu-images policies ─────────────────────────────
-- Queried dynamically so we do not need to know Supabase-generated names.

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename  = 'objects'
      AND (qual      LIKE '%menu-images%'
        OR with_check LIKE '%menu-images%')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', r.policyname);
  END LOOP;
END;
$$;

-- ── 2. Helper: extract restaurant_id from object path ─────────────────────
-- Returns NULL for unrecognised path shapes (denies access safely).

CREATE OR REPLACE FUNCTION public.storage_extract_restaurant_id(obj_name text)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN split_part(obj_name, '/', 1) IN ('categories', 'venue')
      AND split_part(obj_name, '/', 2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN split_part(obj_name, '/', 2)::uuid

    WHEN split_part(obj_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN split_part(obj_name, '/', 1)::uuid

    ELSE NULL
  END;
$$;

REVOKE EXECUTE ON FUNCTION public.storage_extract_restaurant_id(text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.storage_extract_restaurant_id(text) FROM anon;
REVOKE EXECUTE ON FUNCTION public.storage_extract_restaurant_id(text) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.storage_extract_restaurant_id(text) TO authenticated;

-- ── 3. Helper: ownership check ────────────────────────────────────────────
-- SECURITY DEFINER so it can read restaurants and staff tables during
-- policy evaluation without hitting their own RLS.
-- Returns false for NULL input (non-matching paths).

CREATE OR REPLACE FUNCTION public.can_manage_restaurant_images(p_restaurant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  SELECT
    EXISTS (
      SELECT 1 FROM public.restaurants
      WHERE id = p_restaurant_id
        AND owner_id = auth.uid()
    )
    OR
    EXISTS (
      SELECT 1 FROM public.staff
      WHERE restaurant_id = p_restaurant_id
        AND id   = auth.uid()
        AND role = 'manager'
    );
$$;

REVOKE EXECUTE ON FUNCTION public.can_manage_restaurant_images(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.can_manage_restaurant_images(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.can_manage_restaurant_images(uuid) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.can_manage_restaurant_images(uuid) TO authenticated;

-- ── 4. Replacement policies ───────────────────────────────────────────────

-- Public read: unchanged. Customer menus must be readable without login.
CREATE POLICY "menu_images_public_read"
  ON storage.objects
  FOR SELECT
  USING (bucket_id = 'menu-images');

-- Upload: caller must own or manage the venue whose folder they are writing to.
CREATE POLICY "menu_images_auth_insert"
  ON storage.objects
  FOR INSERT
  WITH CHECK (
    bucket_id = 'menu-images'
    AND public.can_manage_restaurant_images(
          public.storage_extract_restaurant_id(name)
        )
  );

-- Overwrite: same ownership check on both the row being replaced and the
-- new row (Postgres UPDATE evaluates USING against the existing row and
-- WITH CHECK against the replacement).
CREATE POLICY "menu_images_auth_update"
  ON storage.objects
  FOR UPDATE
  USING (
    bucket_id = 'menu-images'
    AND public.can_manage_restaurant_images(
          public.storage_extract_restaurant_id(name)
        )
  )
  WITH CHECK (
    bucket_id = 'menu-images'
    AND public.can_manage_restaurant_images(
          public.storage_extract_restaurant_id(name)
        )
  );

-- Delete: same ownership check.
CREATE POLICY "menu_images_auth_delete"
  ON storage.objects
  FOR DELETE
  USING (
    bucket_id = 'menu-images'
    AND public.can_manage_restaurant_images(
          public.storage_extract_restaurant_id(name)
        )
  );

COMMIT;
