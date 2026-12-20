# The customer menu hero

Settled 19 December 2026. Build to this.

## What it is

The customer menu's existing header becomes a photograph. Not a new section
above the header: the header itself. There must never be two stacked heroes.

An owner can put up two kinds of image:

- **Photographs of his venue.** These stay up.
- **Flyers for a show.** These carry a date and come down by themselves.

With one image it is a still header. With more than one it slides.

## What sits where

**Fixed on the header, on every slide:** the venue name, its address and its
phone. These come from `restaurants` and do not change as the slides move.

**Per slide:** a short caption of the owner's own words. A venue photograph may
have none. A flyer says what the show is and when.

## Flyers coming down by themselves

Each slide may carry an optional `show_until` date. A venue photograph has
none and stays up. A flyer has one and stops appearing after it.

**This date is a business day, not a calendar day.** A flyer for Saturday night
must still be on screen at 2am on Sunday, because 2am Sunday is still Saturday's
business day in this system. Work it out with `business_day_window` in the
venue's own timezone. Do NOT compare against the browser's date, and do NOT
compare against `now()` in UTC.

Three separate production bugs on this project came from code working out the
date for itself instead of asking the database. This is the fourth chance to
make that mistake. Take the window from the database.

An expired slide is hidden, not deleted. The owner can see it in admin, with its
date shown, and put it back by changing the date.

## Ordering and limits

The owner sets the order. Expired slides drop out of the running order by
themselves without disturbing the rest.

At most 8 slides. Nobody sees the ninth, and a venue on its own wifi should not
be made to load it.

## The images themselves

Owners upload photographs straight off a phone, which are 3 to 5MB. Resize on
upload. Target around 1600px on the long edge, WebP, and keep each file under
roughly 300KB. A menu that takes ten seconds to open on venue wifi has failed
whatever it looks like.

They go in the existing `menu-images` bucket, under the ownership scoping that
migration 070 put in place. Do not widen those policies.

## The slider

- Auto-advances about every 5 seconds, and the customer can swipe.
- Touching it stops the auto-advance; it does not resume and fight him.
- `prefers-reduced-motion` means no auto-advance at all. The first slide shows
  and the customer swipes if he wants to.
- Readable on a phone in a dark bar: the caption and the venue details sit over
  a photograph, so they need a scrim or a solid band behind them. Measure it.

## When there are no images

The header stays exactly as it is today. No empty box, no broken image icon, no
placeholder that a customer can see. A venue that never uploads anything must
not look broken.

## The grant trap. Read this before writing the migration.

On 16 December the customer menu went down for every new customer because
migration 071 added two columns to `restaurants` and nobody granted them to
`anon`. The role has COLUMN-LEVEL SELECT on that table, recorded in migration
074.

So: any new column on `restaurants`, and any new table the customer menu reads,
needs an explicit grant to `anon` **in the same migration that creates it**.
Never by hand in the dashboard. A new `hero_slides` table needs its own
`GRANT SELECT` and its own RLS policy, both written down.

If you forget this, the menu does not error. It goes blank for every customer
whose phone has no cached copy, and nobody finds out until the owner rings.

## Also in this job

An item priced at zero must not show "₦0" anywhere on the customer menu.
