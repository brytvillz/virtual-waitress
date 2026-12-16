-- Migration 073: Grant SELECT on address and phone columns of public.restaurants
-- to anon and authenticated.
--
-- Background
-- ----------
-- public.restaurants has COLUMN-LEVEL SELECT grants for anon, not a table-level
-- grant. This is intentional: the table also contains owner_id, plan, plan_status,
-- plan_expires_at, trial_ends_at, and signup_promo_id which must not be exposed to
-- anonymous customers. A table-level GRANT would expose all of those.
--
-- Migration 071 (commit 398f3aa) added the `address` and `phone` columns and also
-- updated the client-side loadMenuData query to SELECT them. The columns were never
-- granted to anon, so every menu load fails with PostgreSQL error 42501
-- (permission denied for column) and the customer menu shows
-- "Unable to load menu — please reload the page."
--
-- Fix
-- ---
-- Grant column-scoped SELECT on address and phone to anon (customer menu reads).
-- Grant column-scoped SELECT and UPDATE on address and phone to authenticated
-- (owner settings page reads and writes those columns and may be blocked the same
-- way). GRANT is idempotent — granting a privilege already held is harmless.

GRANT SELECT (address, phone) ON public.restaurants TO anon;

GRANT SELECT (address, phone), UPDATE (address, phone)
  ON public.restaurants TO authenticated;
