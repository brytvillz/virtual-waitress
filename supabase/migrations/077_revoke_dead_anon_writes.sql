-- 077: Revoke dead anon write privileges.
--
-- Analysis of staging policies and anon table privileges found that anon
-- held INSERT, UPDATE and DELETE on every public base table through the
-- project default table grants. No anon or public write policy exists on
-- any table except waiter_calls, where anon_insert_waiter_calls permits
-- INSERT for the customer Call Waiter button.
--
-- Every other anon INSERT, UPDATE and DELETE grant is unusable because row
-- level security was already refusing those writes. Revoking these grants
-- changes no behaviour; it is defence in depth so access does not depend on
-- a single policy remaining correct.
--
-- waiter_calls INSERT is deliberately left in place because the customer
-- menu writes to waiter_calls directly from an unauthenticated client.
-- Customer orders go through customer_place_order(), which is SECURITY
-- DEFINER and granted to anon, so orders and order_items need no anon write
-- privileges.
--
-- Only anon write privileges are touched. No SELECT grant is changed and
-- nothing is changed for authenticated.

BEGIN;

REVOKE INSERT, UPDATE, DELETE ON public.cancellation_requests    FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.device_pairing_codes     FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.devices                  FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.hero_slides              FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.menu_categories          FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.menu_items               FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.order_history            FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.order_items              FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.order_throttle_rejections FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.orders                   FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.pairing_attempts         FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.promo_codes              FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.push_subscriptions       FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.restaurants              FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.shift_assignments        FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.signup_attempts          FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.staff                    FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.tables                   FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.tabs                     FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.void_requests            FROM anon;
REVOKE UPDATE, DELETE ON public.waiter_calls                     FROM anon;

COMMIT;
