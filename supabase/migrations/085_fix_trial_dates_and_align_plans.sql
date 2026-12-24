-- migration 085: fix bad trial dates (Group A) and align plan across locations (Item 4)

-- Group A: 17 locked venues whose trial_ends_at was stamped by the old
-- create-restaurant bug (14 days unconditionally). None have an active pro plan;
-- none have plan_expires_at set. Clearing trial_ends_at moves them to the
-- permanent branch (trial_ends_at null AND plan_expires_at null).
UPDATE public.restaurants
SET trial_ends_at = NULL
WHERE trial_ends_at IS NOT NULL
  AND trial_ends_at + interval '2 days' <= now()
  AND NOT (
    plan = 'pro' AND plan_status = 'active'
    AND (plan_expires_at IS NULL OR plan_expires_at > now())
  );

-- Item 4: align locations of one owner to Ichiban's plan (pro, active, no expiry).
-- Three venues carried plan='free' because add-location did not inherit plan
-- before commit 3411669 (2026-12-06).
UPDATE public.restaurants
SET plan = 'pro', plan_status = 'active', plan_expires_at = NULL
WHERE owner_id = '4ae13e7b-9f3c-4a9a-961c-314cb5125784'
  AND plan = 'free';

-- Item 4: align locations of another owner to their oldest venue's plan
-- (pro, active, expiring 2027-09-29).
UPDATE public.restaurants
SET plan        = 'pro',
    plan_status = 'active',
    plan_expires_at = '2027-09-29 19:21:13.123508+00'
WHERE owner_id = 'b0542e6b-0cea-4ceb-8e09-a94ccc988298'
  AND plan = 'free';
