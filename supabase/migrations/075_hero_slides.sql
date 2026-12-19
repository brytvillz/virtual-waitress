-- ============================================================
-- MIGRATION 075: hero_slides — per-venue photo/flyer carousel
--
-- A restaurant owner can upload up to 8 slides. Each slide has an image URL,
-- an optional caption, an optional show_until date, and a sort order. The
-- customer menu displays live slides as a header carousel; the admin shows
-- all slides including expired ones so the owner can reinstate them.
--
-- THE GRANT TRAP
-- On 16 December the customer menu went down because migration 071 added
-- columns to restaurants and nobody granted them to anon. This migration
-- must not repeat that. The table-level GRANT to anon and the anon RLS
-- policy are both written here, in the same migration that creates the
-- table.
--
-- EXPIRY IS A BUSINESS DAY, NOT A CALENDAR DAY
-- A Saturday-night flyer must stay on screen at 2am Sunday because 2am
-- Sunday is still Saturday's business day in this system. The anon SELECT
-- policy calls hero_slide_is_live(), which wraps order_business_day()
-- (migration 049) for the venue's own timezone and business_day_start.
-- Application code does not compute the date itself.
-- ============================================================

BEGIN;

-- ── 1. Table ──────────────────────────────────────────────────────────────────

CREATE TABLE public.hero_slides (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid        NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  image_url     text        NOT NULL,
  caption       text,                     -- optional owner caption
  show_until    date,                     -- NULL = stays up permanently; a date = expires after that business day
  sort_order    integer     NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_hero_slides_restaurant_order
  ON public.hero_slides (restaurant_id, sort_order);

-- ── 2. Helper: is a slide currently live? ─────────────────────────────────────
--
-- Returns true when the slide should appear on the customer menu:
--   - show_until IS NULL (a permanent venue photograph), or
--   - show_until >= the restaurant's current business day.
--
-- The business day is computed by order_business_day(restaurant_id, now()),
-- which applies the venue's own timezone and business_day_start boundary.
-- A flyer dated for a Saturday night remains live at 2am Sunday because
-- order_business_day returns Saturday for that moment.
--
-- SECURITY DEFINER so the function can read public.restaurants (for
-- timezone and business_day_start) regardless of the caller's RLS context.
-- Granted to both anon and authenticated: anon needs it in the SELECT
-- policy; authenticated needs it to query their own slides by liveness.
--
-- Called from the anon SELECT policy USING clause. Calling order_business_day
-- internally is safe because SECURITY DEFINER executes as the function's
-- owner (postgres), which can call that revoked function without restriction.

CREATE OR REPLACE FUNCTION public.hero_slide_is_live(
  p_restaurant_id uuid,
  p_show_until    date
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p_show_until IS NULL
    OR p_show_until >= public.order_business_day(p_restaurant_id, now())
$$;

REVOKE EXECUTE ON FUNCTION public.hero_slide_is_live(uuid, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hero_slide_is_live(uuid, date) FROM anon;
REVOKE EXECUTE ON FUNCTION public.hero_slide_is_live(uuid, date) FROM authenticated;
GRANT  EXECUTE ON FUNCTION public.hero_slide_is_live(uuid, date) TO anon;
GRANT  EXECUTE ON FUNCTION public.hero_slide_is_live(uuid, date) TO authenticated;

-- ── 3. Row-level security ─────────────────────────────────────────────────────

ALTER TABLE public.hero_slides ENABLE ROW LEVEL SECURITY;

-- anon may read live (non-expired) slides only.
-- hero_slide_is_live() handles the business-day expiry check.
CREATE POLICY "hero_slides_anon_select"
  ON public.hero_slides
  FOR SELECT TO anon
  USING (public.hero_slide_is_live(restaurant_id, show_until));

-- The venue owner may read ALL their slides (including expired ones) so
-- they can see dates and reinstate a slide by changing show_until.
CREATE POLICY "hero_slides_owner_select"
  ON public.hero_slides
  FOR SELECT TO authenticated
  USING (public.owns_restaurant(restaurant_id));

-- The owner may insert new slides for their own venue.
CREATE POLICY "hero_slides_owner_insert"
  ON public.hero_slides
  FOR INSERT TO authenticated
  WITH CHECK (public.owns_restaurant(restaurant_id));

-- The owner may update their own venue's slides (caption, date, order).
CREATE POLICY "hero_slides_owner_update"
  ON public.hero_slides
  FOR UPDATE TO authenticated
  USING  (public.owns_restaurant(restaurant_id))
  WITH CHECK (public.owns_restaurant(restaurant_id));

-- The owner may delete their own venue's slides.
CREATE POLICY "hero_slides_owner_delete"
  ON public.hero_slides
  FOR DELETE TO authenticated
  USING (public.owns_restaurant(restaurant_id));

-- ── 4. Grants ─────────────────────────────────────────────────────────────────
--
-- hero_slides holds no commercial, billing, or private data. A table-level
-- SELECT grant to anon is correct and sufficient; column-level scoping is
-- not needed. Grant before any revoke so there is no window of zero access.

GRANT SELECT                             ON public.hero_slides TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE     ON public.hero_slides TO authenticated;

COMMIT;
