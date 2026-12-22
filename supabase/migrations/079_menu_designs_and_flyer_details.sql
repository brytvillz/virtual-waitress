-- 079: Five new menu designs, Poolside Pop default, and detailed flyer fields.
--
-- All venues move to the new Poolside Pop design by default. Owners can switch
-- to any of the other four designs from Menu > Menu design.
--
-- Flyers and events gain title, short description, event date, start/end time,
-- entry details and a publish flag. The existing image, show_until and
-- sort_order columns remain in place.

BEGIN;

ALTER TABLE public.restaurants
  ALTER COLUMN menu_theme SET DEFAULT 'poolside-pop';

UPDATE public.restaurants
  SET menu_theme = 'poolside-pop';

ALTER TABLE public.hero_slides
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS event_date date,
  ADD COLUMN IF NOT EXISTS start_time text,
  ADD COLUMN IF NOT EXISTS end_time text,
  ADD COLUMN IF NOT EXISTS entry_info text,
  ADD COLUMN IF NOT EXISTS is_published boolean NOT NULL DEFAULT true;

-- hero_slides already has table-level SELECT for anon; the explicit column
-- grant records the new customer-readable columns as well.
GRANT SELECT (
  title, description, event_date, start_time, end_time, entry_info, is_published
) ON public.hero_slides TO anon;

COMMIT;
