# TODO

## Before first real venue goes live

- **Session replay decision:** decide whether session replay is wanted for support. If yes: add a clear disclosure to the privacy policy first, then switch it on in `admin-next/sentry.client.config.ts` (and `menu-next` if customer-facing replay is also wanted). Do not enable it before the disclosure is live.

## Before second customer

- Turn on "Confirm email" in the Supabase dashboard (Authentication → Sign In / Providers → Email)
- Keep `email_confirm: false` in `create-restaurant` — that value means "not yet confirmed, must go through the flow"; changing it to `true` would bypass confirmation entirely
- Login page: if Supabase returns "Email not confirmed", send a fresh 8-digit code and show the code screen instead of an error
- Must be done AFTER custom SMTP (Resend) is live — the built-in mailer's 3 emails/hour cap makes this unreliable at any real signup volume

## Admin panel restructure

Two governing principles:

- **One screen answers one question.** The current Analytics page tries to
  answer five at once, which is why it feels crowded.
- **Every number can be opened.** Tapping a total shows the rows behind it.
  A number you cannot open is decoration.

Five sections:

**TODAY** — only what is happening right now. Open tabs, live orders,
cancellation requests waiting, money collected so far, money still owed.
Nothing historical.

**HISTORY** — pick a day or a range. That day's total split by cash, transfer
and POS. Every order. Every tab. Every cancellation with its reason and who
approved it. Three sub-screens exist (Waiters, Bar, Payments) and an overview
tab now shows totals, payment split, and approved cancellations for the range.
What remains: per-order and per-tab browsing.

**STAFF** — pick one waiter and a period. What he handled, what he collected,
what is still unpaid, what he asked to cancel and how many were approved.
One person, one page.

**MENU** — what sells and what does not, over a chosen period, including items
never ordered.

**SETTINGS** — only things that configure the venue. Nothing that reports.

Also: when a venue has `uses_table_numbers` off, the Tables page, the QR
page and table assignment must disappear from the admin navigation entirely.

---

## Pre-pilot blockers

- ~~**PRE-PILOT BLOCKER — Waiter session not killed on Remove.** `access_code = null` only blocked new logins; Supabase auth refresh ran independently and a removed waiter's session renewed indefinitely. Fix: `suspended_at` column (nullable timestamp) on `staff`; `current_staff_restaurant()` and `current_staff_role()` return NULL when set; `revoke_staff_sessions()` SECURITY DEFINER RPC kills refresh tokens and sets `not_after`; `suspend-staff` edge function calls RPC then sets `suspended_at` and nulls `access_code`; WaiterApp detects `suspended_at` on empty-fetch and returns to login screen; admin button renamed to "Suspend" with inline confirmation. Migration 041. [landed]~~

---

## Known gaps — plan before fixing

- **No staging environment and no staging waiter login.** Every change deploys directly to production. There is no staging Supabase project, no staging Vercel environment, and no staging access code for the waiter login. A production incident caused by this is the reason this entry exists. Plan: a staging Supabase project, a staging Vercel branch pointed at it, and a staging access code that only reaches the staging board.

- **No way for an owner to create a manager account from the dashboard.** `staff.role` supports `'waiter'` and `'manager'`. Manager accounts get elevated access: `can_manage_restaurant_images()`, the admin dashboard staff page, and other functions recognise the role. But the `create-waiter` edge function hardcodes `role: 'waiter'`, and the admin staff page shows existing managers with no "Add manager" form or button. Creating a manager today requires a direct database insert.

- ~~**Pro plan expiry: no sidebar warning.**~~ [fixed] A ≤7-day expiry countdown now shows in the sidebar chip (`'pro-expiring'` in `getTrialStatus`), matching the `trial-warning` treatment. `plan_expires_at = null` (pilot codes, permanent plans) is unaffected. Note: `trialStatus.type` gates nothing in the codebase; it only decides the sidebar chip. There is no plan enforcement after expiry — owners retain full access after the plan lapses. That is a separate decision not yet made.

- **No warning to the owner when the last active flyer expires.** The customer-facing events section is driven by `hero_slides.show_until` (a date column; NULL means permanent). Whether a slide is live is decided by `hero_slide_is_live(restaurant_id, show_until)`, which compares `show_until` against `order_business_day()` — not the calendar date — so a slide stays visible through the whole of its last day and through the early hours after midnight (a bar's business day begins at 06:00). When all slides pass their `show_until` date, the events section disappears from the customer menu without alerting the owner. The owner's own RLS policy deliberately shows them expired slides, which is why the owner cannot tell from the dashboard that customers have stopped seeing the events section. The fix is a banner in the admin dashboard driven by a query on `hero_slides.show_until`, shown when no active slides remain.

---

## Known and accepted

- **Business-day calculation exists in four places.** `businessDayDate()` in `DashboardShell.tsx` (client-side TypeScript) mirrors `order_business_day()` in migration 049 (SQL), with similar date logic also in `rangeUtils.ts` and `WaiterApp.tsx`. Not being consolidated — noted so the duplication is on record.

- **"Anyone can view menu items" (menu_items, role: public, qual: true).** Any anonymous caller — including unauthenticated browsers and paired devices — can SELECT all rows from `menu_items`, including names, prices, and photos, for every venue on the platform. This is intentional: the customer-facing menu screen runs anonymously, and a menu is a public document. No changes planned.

- **Tabs section is muted behind `SHOW_TABS = false` in WaiterApp.tsx.** The underlying data model is complete: tabs, `tab_id` on orders, running totals, and the Served and Shift screens all handle tab orders correctly. The UI is hidden because the design for two groups sharing one physical table, and for splitting the bill between them, has not been settled. To re-enable: flip `SHOW_TABS = true`. The muted button renders as `disabled` with "Available soon" subtext so customers are not confused.

- **Served section "Mark paid" has no explicit status gate.** The button's safety relies entirely on `fetchServed` returning only `served` orders, not on a status check at render time. This is not a live bug, but it is an implicit dependency: unlike the Order section's "Mark served" (gated on `isReady`), the Served button would fire on any order status that ever appeared in that list. Acceptable for now; note it if the query ever changes.

---

## Staff event log

Staff suspension has no history. Reactivating clears `suspended_at`, so only the most recent reactivation survives and the suspensions themselves leave no record. Orders have `order_history`; staff access events have nothing equivalent. A staff event log before any venue with more than two or three staff. Do not build now.

## Close of night screen

- **Junk-dismissal reason convention for cancel_order.** The admin dashboard already calls `cancel_order(order_id, reason)`, which records the cancellation in `order_history` with `changed_by` and the reason. Once the close-of-night screen exists, it should show dismissals (flood junk cleared by owner or manager) on their own line, separate from legitimate cancellations. A simple convention: agree on a reserved reason string (e.g. `'__dismiss__'`) so the report can count them without a schema change. Do not build this now — wait until the report screen is designed.

## Customer menu — plan before changing

- **Menu renders nothing when JavaScript is disabled or the bundle fails to load.** The customer menu is a client-rendered app that fetches from Supabase in the browser. A customer whose browser has JavaScript blocked or whose connection drops the JS bundle sees a blank page, not a menu. This is an architectural gap: the menu needs server rendering or at minimum a meaningful `<noscript>` fallback, because the menu is the product's only customer-facing screen.
- Item descriptions don't show. Ichiban CSV has no description column, so likely no bug; decide whether descriptions are needed.
- Past bug: +/- buttons didn't work on first tap, and the pop-up appeared before any item was added. Design the button and pop-up behaviour properly before touching this code.
