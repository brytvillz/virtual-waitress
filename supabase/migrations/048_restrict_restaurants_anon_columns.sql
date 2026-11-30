-- ============================================================
-- MIGRATION 048: Restrict anon column access on restaurants
-- ============================================================
--
-- Background
-- ----------
-- The customer menu (MenuApp) reads restaurants as the anon role.
-- Previously the row-level SELECT policy was the only gate, meaning
-- an unauthenticated caller could read every column, including
-- commercial fields (plan, plan_status, plan_expires_at, owner_id,
-- trial_ends_at, etc.) if the row matched the RLS policy.
--
-- This migration replaces the table-level SELECT grant for anon
-- with column-level grants covering only the columns the customer
-- menu actually needs. The RLS policy is left untouched. The
-- authenticated role is not changed.
--
-- Column survey (anon callers only)
-- ----------------------------------
-- MenuApp slug→id lookup : id
-- MenuApp full load      : id, slug, name, tagline, whatsapp,
--                          accent_color, menu_theme,
--                          customer_ordering_enabled,
--                          allow_call_waiter,
--                          ada_name, ada_emoji, ada_welcome, ada_idle,
--                          timezone
-- QR card generator      : no Supabase query (uses URL params)
-- WaiterApp              : authenticated only (after verifyOtp/session)
-- BarApp                 : authenticated only (after verifyOtp/session)
-- ============================================================

-- Remove the broad table-level SELECT grant so anon cannot read
-- columns we do not explicitly re-grant below.
REVOKE SELECT ON public.restaurants FROM anon;

-- Re-grant only the columns the customer menu requires.
GRANT SELECT (
  id,
  slug,
  name,
  tagline,
  whatsapp,
  accent_color,
  menu_theme,
  customer_ordering_enabled,
  allow_call_waiter,
  ada_name,
  ada_emoji,
  ada_welcome,
  ada_idle,
  timezone
) ON public.restaurants TO anon;
