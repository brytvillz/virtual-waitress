# Supabase project base

This directory is **not** part of the numbered migration chain. It records
things that exist on production but were never created by a migration, so a
fresh Supabase project can rebuild the database from scratch.

## What was found

1. **Hand-made order policy `"Anyone can place an order"`**
   - Existed on production `public.orders`, created by hand in the dashboard.
   - Never appeared in `schema.sql` or any migration.
   - Migration `037_close_order_insert_hole.sql` dropped it on production.
   - Migration 037 now uses `DROP POLICY IF EXISTS` with an agreed comment
     explaining the exception, because a fresh database never has the policy.

2. **`public.rls_auto_enable()` function and `ensure_rls` event trigger**
   - Installed by the Supabase project option **"Enable RLS on new tables
     automatically"**.
   - Production has them. Staging was created without that option, which is
     why migration 042 failed there.
   - Recorded in `000_project_base.sql`.

3. **Project option "Grant API access to new tables automatically"**
   - Production has it and staging was created without it.
   - It creates default privileges for role `postgres` in schema `public`,
     giving new tables and sequences full access for `anon`, `authenticated`
     and `service_role`.
   - Recorded in `000_project_base.sql`.
   - Tables created on staging before this base was applied do not have those
     default grants.

4. **Three hand-made columns on `public.restaurants`**
   - `billing_cycle text`
   - `plan_started_at timestamptz`
   - `menu_theme text DEFAULT 'nightlife-dark'::text`
   - Present on production and in no migration. Recorded in
     `010_hand_made_objects.sql`.
   - `menu_theme` is required by both the customer menu redesign and the owner
     theme control. Without it those features fail with no useful error.
   - Column ordinal positions will differ from production because production
     interleaved these columns when they were added by hand.

5. **`schema.sql` defect**
   - The committed `schema.sql` created `tables` with a column named `number`
     and no `label`, then later tried to create the same table with
     `table_number` and `label` and inserted rows using `table_number`.
   - The file has been corrected to use `table_number` and `label` from the
     start.
   - Its INSERT statements also require a pre-existing `restaurants` row
     (`78698609-5135-4d35-8eb3-7f33dd828ecc`) and `auth.users` row
     (`7875627b-64b6-4728-8861-59378ff5fdc5`). Those are supplied separately
     when rebuilding.
   - Migration `019` never existed. It is a numbering gap, not a deleted
     migration.

## Build order for a fresh project

1. Create the Supabase project with both project options enabled:
   **"Enable RLS on new tables automatically"** and
   **"Grant API access to new tables automatically"**.
   If a project was created without them, apply
   `supabase/base/000_project_base.sql` before anything else.
2. Apply `supabase/schema.sql`, with the required prerequisite `auth.users`
   and `restaurants` rows supplied so its seed inserts succeed.
3. Apply `supabase/base/010_hand_made_objects.sql`.
4. Replay migrations `001` through `075` in order. There is no `019`.
5. Seed any test venue data separately.
