-- ============================================================
-- MIGRATION 049: Add business_day stamp to orders
-- ============================================================
--
-- Purpose
-- -------
-- Add a date column `business_day` to orders so that reporting
-- can group by business day without re-running the timezone and
-- business_day_start arithmetic on every query.
--
-- A "business day" for a restaurant is the calendar date in the
-- restaurant's own timezone such that:
--   - If local time >= business_day_start → today's date
--   - If local time <  business_day_start → yesterday's date
--
-- This is the same rule business_day_window() uses. The helper
-- function below is derived directly from that function body
-- (migration 018, lines 675-725) so they cannot disagree.
--
-- business_day_window() body (source of truth — copied verbatim):
--
--   SELECT timezone, business_day_start
--   INTO   v_tz, v_start_time
--   FROM   public.restaurants WHERE id = p_restaurant_id;
--   ...
--   v_local_now  := now() AT TIME ZONE v_tz;
--   v_local_time := v_local_now::time;
--   v_local_date := v_local_now::date;
--   IF v_local_time < v_start_time THEN
--     v_local_date := v_local_date - 1;
--   END IF;
--
-- The function below applies the same logic to an arbitrary
-- timestamptz instead of now().
--
-- Security model
-- --------------
-- order_business_day() and its trigger wrapper are both SECURITY DEFINER.
-- This is required because orders can be inserted by multiple roles:
--
--   anon        — customer menu uses customer_place_order() RPC, itself a
--                 SECURITY DEFINER function that inserts into orders; the
--                 trigger fires within that SECURITY DEFINER chain.
--   authenticated — bar screen (BarApp) inserts directly as an authenticated
--                 device session; the trigger must be able to read restaurants
--                 regardless of that session's RLS context.
--
-- Without SECURITY DEFINER on order_business_day(), the trigger would call
-- it as the inserting role, which may have no SELECT access on restaurants
-- (anon lost table-level SELECT in migration 048; authenticated is subject
-- to RLS). SECURITY DEFINER means the function always executes as its owner
-- (postgres) and can read the restaurants row unconditionally.
--
-- Failure safety (trigger)
-- ------------------------
-- The BEFORE INSERT trigger wraps its entire body in EXCEPTION
-- WHEN OTHERS to swallow every error, including:
--   - Restaurant row not found (NEW.restaurant_id missing, wrong, or deleted)
--   - Any unexpected exception from AT TIME ZONE or arithmetic
--   - Any transient error
-- On any failure it assigns NULL to NEW.business_day and returns
-- NEW unchanged, so the INSERT proceeds. A NULL value here is
-- always preferable to a failed order save.
-- ============================================================


-- ── 1. Add the column ──────────────────────────────────────────────────────

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS business_day date;


-- ── 2. Helper: compute business day from a timestamp ──────────────────────
--
-- Returns the business-day date for p_ts in the restaurant's own timezone.
-- Identical arithmetic to business_day_window(); just accepts an arbitrary
-- timestamptz instead of now() so we can use it for backfill too.
--
-- Falls back to 'Africa/Lagos' and '06:00' if those fields are empty,
-- matching common Nigerian venue defaults.
--
-- Called by trigger and backfill; not exposed publicly.

CREATE OR REPLACE FUNCTION public.order_business_day(
  p_restaurant_id uuid,
  p_ts            timestamptz
)
RETURNS date
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tz         text;
  v_start_time time;
  v_local_ts   timestamptz;
  v_local_time time;
  v_local_date date;
BEGIN
  SELECT
    COALESCE(NULLIF(TRIM(timezone), ''), 'Africa/Lagos'),
    COALESCE(business_day_start,         '06:00'::time)
  INTO v_tz, v_start_time
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  -- Restaurant not found — return NULL; caller decides what to do.
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_local_ts   := p_ts AT TIME ZONE v_tz;
  v_local_time := v_local_ts::time;
  v_local_date := v_local_ts::date;

  -- Same rule as business_day_window: if local time is before the
  -- day-start boundary, the timestamp belongs to yesterday's business day.
  IF v_local_time < v_start_time THEN
    v_local_date := v_local_date - 1;
  END IF;

  RETURN v_local_date;
END;
$$;

-- Not called by any client role; trigger functions need no grant.
REVOKE EXECUTE ON FUNCTION public.order_business_day(uuid, timestamptz) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.order_business_day(uuid, timestamptz) FROM anon;
REVOKE EXECUTE ON FUNCTION public.order_business_day(uuid, timestamptz) FROM authenticated;


-- ── 3. Trigger function ───────────────────────────────────────────────────
--
-- Fills NEW.business_day before the row is written.
--
-- Failure guarantee: the EXCEPTION WHEN OTHERS block catches every
-- possible error — restaurant not found, bad timezone string, arithmetic
-- overflow, anything — assigns NULL, and returns NEW so the INSERT
-- proceeds. The column is nullable precisely because we cannot
-- guarantee the helper succeeds; a missing stamp is never worse than
-- a lost order.

CREATE OR REPLACE FUNCTION public.trg_orders_set_business_day()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  BEGIN
    NEW.business_day := public.order_business_day(
      NEW.restaurant_id,
      COALESCE(NEW.created_at, now())
    );
  EXCEPTION WHEN OTHERS THEN
    -- Swallow every error. A NULL business_day is acceptable;
    -- a failed INSERT is not.
    NEW.business_day := NULL;
  END;

  RETURN NEW;
END;
$$;

-- Trigger functions are invoked by the engine, not by roles.
REVOKE EXECUTE ON FUNCTION public.trg_orders_set_business_day() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.trg_orders_set_business_day() FROM anon;
REVOKE EXECUTE ON FUNCTION public.trg_orders_set_business_day() FROM authenticated;

CREATE TRIGGER trg_orders_set_business_day
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_orders_set_business_day();


-- ── 4. Backfill existing rows ─────────────────────────────────────────────
--
-- Sets business_day for every row where it is currently NULL.
-- Runs the same helper used by the trigger so old and new rows
-- are computed identically.

UPDATE public.orders
SET    business_day = public.order_business_day(restaurant_id, created_at)
WHERE  business_day IS NULL
AND    created_at   IS NOT NULL;


-- ── 5. Index ──────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_orders_restaurant_business_day
  ON public.orders (restaurant_id, business_day);


-- ── 6. Verification (run manually after migration, do not execute here) ───────
--
-- Check that no row was left with a null business_day after backfill.
-- missing_with_ts = 0 means every row that had a created_at was stamped.
-- A non-zero missing_no_ts is acceptable: those rows had no timestamp to
-- compute from and the trigger will stamp new inserts going forward.
--
-- SELECT
--   COUNT(*) FILTER (WHERE business_day IS NULL AND created_at IS NOT NULL) AS missing_with_ts,
--   COUNT(*) FILTER (WHERE business_day IS NULL AND created_at IS NULL)     AS missing_no_ts,
--   COUNT(*)                                                                 AS total_rows
-- FROM public.orders;
