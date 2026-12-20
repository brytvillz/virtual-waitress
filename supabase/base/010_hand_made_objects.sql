-- These objects exist on production and in no migration. They were added by
-- hand in the Supabase dashboard. Verified against production's
-- information_schema on 20 December 2026. Confirmed that no migration 019
-- ever existed in git history and that no migration file has ever been
-- deleted. Column ordinal positions will not match production, because
-- production interleaved these when they were added by hand. That difference
-- is expected and accepted.

-- Note on menu_theme specifically: the customer menu redesign and the owner
-- theme control both depend on this column, so a rebuild without it would
-- leave the theme feature dead with no error.

ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS billing_cycle text;
ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS plan_started_at timestamptz;
ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS menu_theme text DEFAULT 'nightlife-dark'::text;
