# Virtual Waitress: project brief

Read this file in full before writing any code. It is the project's context and
its history of expensive mistakes.

## What this is

A bar and restaurant ordering system. A customer scans a QR code at his table,
sees the venue's menu, and orders. A waiter takes the order to the bar. The
barman serves it and records who collected it. At the end of the night the
owner can see what each waiter owes him.

**The job this product exists to do is help an owner settle up with his
waiters.** Everything else serves that.

One real venue trades on it: Ichiban Pool Palace, Nkwo Nnewi, Anambra State.
The other 57 venues in the database are test venues belonging to one account.

## Who you are working for

Bright Chisom Ezeribe, Director, Ngwangwa Digital Systems Ltd, Nnewi. He is the
owner of this product, not a client. He does not write code himself: he reads
your reports, checks them, and decides.

How to work with him:

- One task at a time. One commit per job. Stop and report after each.
- **Never push. He pushes.** Nothing reaches production without his word.
- Plain language in reports. He is not a developer.
- Say what you verified and how. "I checked" without saying what you ran is
  worth nothing to him.
- When something cannot be verified, say so plainly rather than asserting it.
- No em dashes in anything you write for him.

## Standing rules that are not negotiable

1. **No secret in a message, a commit or a log.** No connection string, no
   service-role key, no access code, no pairing code, no password reset token.
2. **No IP address, no phone number and no code value in any log table.**
3. **Staff passwords never leave the staff member.**
4. **Database dumps hold every order and every customer phone number.** They
   never go into a repository.
5. **Never claim a venue, customer, review, result or statistic that does not
   exist.** If a number is not in the database, it does not exist.
6. **Migrations go through the migration path, never the dashboard SQL editor.**
   Reads in the dashboard are fine.
7. **Never edit a migration that has already been applied.** Write a new one.

## The stack

Two Next.js apps in one repository, both TypeScript, Tailwind v4, Supabase,
deployed on Vercel.

- `admin-next` — the owner's dashboard. dashboard.virtualwaitress.com
- `menu-next` — the customer menu, the waiter screen and the bar screen.
  app.virtualwaitress.com

Supabase project ref `rewdizxixvfytxnkcjyh`. Branch is `production`.

**There is no staging database.** Preview and production share one Supabase
project, so every migration lands on the database Ichiban trades on and every
preview deployment reads and writes his live orders. This is the largest
unaddressed risk in the project and it is deferred, not solved. Act
accordingly: additive changes are safe, changes to existing tables are not.

## Four lessons that each cost real money

**1. The business day is not the calendar day.** It starts at 06:00 in the
venue's own timezone, so a night running to 4am belongs to the previous day.
`restaurants.business_day_start` and `restaurants.timezone` are both NOT NULL.
Three separate production bugs came from code working the date out for itself.
Anything that compares a business day must get it from `business_day_window` or
`order_business_day`, in the venue's timezone. Never from the browser's clock
and never from `now()` in UTC.

**2. Row level security fails silently.** A policy that excludes rows makes them
vanish with no error. One bug survived four correct application-layer fixes
because `device_read_orders` omitted `'served'` and the rows were stripped
underneath working code. When a query returns nothing, do not believe it. Check
the policy.

**3. The grant trap.** On 16 December the customer menu went down for every new
customer. Migration 071 added two columns to `restaurants`; nobody granted them
to `anon`; the select failed with 42501; the menu died. `anon` holds
COLUMN-LEVEL SELECT on `restaurants`, recorded in migration 074.

So: **any new column on `restaurants`, and any new table the customer menu
reads, needs its explicit grant to `anon` in the same migration that creates
it.** If you forget, nothing errors. The menu goes blank for every customer
whose phone has no cached copy, and nobody finds out until the owner rings.

**4. A swallowed error produces ghosts.** Optimistic state plus a failed write
plus a poll that restores the row looks exactly like a haunting. Every write on
the bar screen names its action in its error message. Keep it that way.

## The caching behaviour you must know about

`MenuApp` caches the whole menu payload in `localStorage` and swallows
background-refresh failures. That is why the December outage went unnoticed for
days: phones with a cached copy kept working.

Anything whose correctness depends on time, or that must be able to disappear,
must NOT go into that cached payload. Hero slides are fetched fresh on every
load for exactly this reason.

## What is live now

The whole bar side: the barman marks a drink ready, records the collection, and
it appears in Waiters owing you. It survives the waiter marking served first.
Counter sales are the bar's own record. Drill into any waiter and see every item
with its time, tab number, quantity and price.

The waiter screen with four tabs: Order, Bar, Served, My shift.

Staff pay, per waiter per month, defaulting to last month, ranked by sales, with
a CSV export. History as waiters, bar and payments over a date range. Venue
delete with guards. The expanding admin menu.

Hero slides: a venue uploads photographs and show flyers, which expire by
business day. Migration 075, verified live before anything was built on it.

Migrations are applied through 075.

## The theme situation

`restaurants.menu_theme` decides the customer menu's look. Of 58 venues:

- 51 on `nightlife-dark`, the default, which `:root` carries
- 5 on `heritage-gold`, including Ichiban, the one real trading venue
- 2 on `pure-luxury`

The five alternative themes (`street-energy`, `heritage-gold`, `pure-luxury`,
`tropical-bright`, `cafe-light`) and `custom` all still exist.

**There is no control in admin to change a venue's theme.** `menu_theme` is read
into the settings form and saved back, but has no input. It was removed
deliberately during the palette work. So a venue is stuck on whatever it has.

**The accordion is not dead code.** `CategoryList`, `openCatId`, `catRefs`,
`toggleCat` and all the `.mag-category*` CSS are the live path for those seven
venues, Ichiban among them. Do not delete any of it.

## In progress: the default customer menu

`docs/menu-concept.html` is the agreed design. Open it in a browser. It is a
mockup, not production code, but it is what is being built to.

Gated on `useNewHero`, which is true only when `menu_theme` is `nightlife-dark`
or unset. The other themes keep the accordion. Keep that gate.

Done so far: the condensing serif hero, the category rail with square tiles that
expand into a banner, the item sheet with dotted leaders and tabular prices.

`docs/hero-spec.md` holds the hero slide specification.

## Outstanding, in the order he would take it

1. **The staging database.** Deferred five times and it has already cost one
   outage. A second Supabase project, migrations replayed, Vercel's Preview
   variables pointed at it. About an hour, once.
2. **Three real gaps.** There is no way to create a manager, so an owner can
   never hand a night to anybody. Venues created through Add location have no
   staff row for their owner. `alert_sound` saves and does nothing.
3. **The app feel.** No white flash between pages, a loading state that is not
   blank, surviving ten seconds without venue wifi, installing to the home
   screen with its own icon. That is also what the app stores check.
4. **Shortages**, blocked on one answer from the venue: who physically takes
   the cash at the end of the night. Whoever receives money records it, as the
   barman records a collection. A waiter must never record his own handover.
5. Template prices from Ichiban's shelf, the scalability question, the rebrand
   and the domain.

Three words are still waiting on the venue: what **Tabs** means to a barman,
whether **Void** is used or is software jargon, and whether **Business day**
should be plainer on the bar screen.

## Features switched off and why

- **Customer self-ordering:** complete, default off from migration 078, control still available in Settings. The target market is bars and lounges, which take orders through waiters.
- **Call Waiter:** incomplete. No routing design exists for which waiter owns an incoming call, and bars do not reliably number tables. Forced off and the control removed from Settings on 20 December. Do not restore the control until call routing is designed.
- **Lost in the menu redesign:** the "My orders" view in the customer menu, which let a customer see their own orders and running bill. The code that persists the order id still exists; the view that displayed it does not. If customer ordering is ever enabled for a venue, this is missing and needs rebuilding.

## Things that existed on production and in no migration

These were created by hand or by project options rather than by the migration
chain. A database rebuilt from migrations must account for all of them:

1. The hand-made order policy `"Anyone can place an order"` on `public.orders`.
   Migration 037 drops it with `DROP POLICY IF EXISTS` so a fresh database does
   not fail.
2. `public.rls_auto_enable()` and the `ensure_rls` event trigger.
3. The two project options: "Enable RLS on new tables automatically" and
   "Grant API access to new tables automatically".
4. The three hand-made columns on `public.restaurants`: `billing_cycle`,
   `plan_started_at`, and `menu_theme`.
5. The column-scoped SELECT grants on `public.restaurants`, recorded by
   migration 074.
6. The `menu-images` storage bucket. Production's bucket was made by hand long
   ago. It was found missing from the migration chain on 22 December while
   testing item thumbnails on a rebuilt staging database; migration 081 now
   creates it with `ON CONFLICT DO NOTHING`.

## Reaching production from the CLI

- Production is now visible to the CLI because codedbryt@gmail.com was added to the NgwaNgwa Connect organisation on 20 December.
- The repository stays linked to staging. Production is linked only deliberately, for one job, and unlinked after.
- Before any command that writes, print the linked project ref and confirm it. This is not optional. It is the only thing between a mistyped command and 58 live venues, and a third party's live database, sonne-production, is now within reach of the same terminal.
- `supabase db reset --linked` destroys a database completely. Never run it without first printing the linked ref AND counting the rows in `public.restaurants`. Production has 58. Staging has one or two. If the count is 5 or more, stop.
- Migrations 076, 077 and 078 were applied to production by hand in the dashboard before this access existed, and recorded in `supabase_migrations.schema_migrations` afterwards. That route is no longer needed.

## How to report

After each job, tell him: what you changed, what you ran to check it, and what
you could not check. Give real numbers rather than adjectives. If a check
contradicts what you expected, lead with that rather than burying it.

Never label code "dead" unless you have confirmed no theme and no screen reaches
it. On this project the obvious answer has been wrong four times.
