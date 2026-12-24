-- migration 088: optional venue hero photo
--
-- Owners can upload a photograph of their venue. It is shown as the
-- background of the customer-menu hero. The column is nullable — a venue
-- that has never uploaded a photo gets exactly the same hero it has today.
--
-- Column-level grant pattern follows migration 073: the restaurants table
-- uses column-scoped SELECT for anon (not a table-level GRANT) to avoid
-- exposing owner_id, plan, trial_ends_at, and similar sensitive columns.
-- The venue_photo_url column is public data — customer menus must read it.

ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS venue_photo_url text;

-- Customer menus read this column as anon.
GRANT SELECT (venue_photo_url) ON public.restaurants TO anon;

-- Owners and managers read and write it as authenticated.
GRANT SELECT (venue_photo_url), UPDATE (venue_photo_url)
  ON public.restaurants TO authenticated;

-- No new storage policy is needed.  Migration 070 already allows owners
-- and managers to write to any path under venue/{restaurant_id}/.
-- The photo is stored at venue/{restaurant_id}/venue-photo.webp (or .jpg),
-- which falls within that existing policy.
