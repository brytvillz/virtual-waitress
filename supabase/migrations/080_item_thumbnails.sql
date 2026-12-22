-- Migration 080: item thumbnail URLs.
--
-- menu_items.image_url keeps the 1200px JPEG original; thumbnail_url points to
-- the sibling 96px WebP thumbnail stored under the same restaurant UUID folder
-- in the menu-images bucket. Existing rows start NULL and render word-only
-- until the backfill script fills them in.
--
-- menu_items is read by anon on the customer menu and written by authenticated
-- staff in the admin menu editor, so grant the new column explicitly in the
-- same migration.

BEGIN;

ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS thumbnail_url text;

GRANT SELECT (thumbnail_url) ON public.menu_items TO anon;
GRANT SELECT (thumbnail_url), UPDATE (thumbnail_url) ON public.menu_items TO authenticated;

COMMIT;
