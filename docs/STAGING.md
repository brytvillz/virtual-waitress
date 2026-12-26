# Staging Environment

Supabase project: **orxztbehpmnslfmmayev** (`virtual-waitress-staging`, eu-central-1)

---

## 1. Link the CLI to staging

The CLI must be linked to the staging project to run migrations or list their status.

```bash
supabase link --project-ref orxztbehpmnslfmmayev
```

To confirm which project is linked:
```bash
supabase projects list   # "linked: true" on orxztbehpmnslfmmayev means you're set
```

**After a release** — the CLI is re-linked to production (`rewdizxixvfytxnkcjyh`) when deploying. Run the command above to point it back at staging before the next staging operation.

---

## 2. Run the seed

The seed script creates one owner, two venues, menus, waiters, a manager, hero slides, and orders across every status. It is idempotent: running it twice changes nothing.

```bash
SUPABASE_URL=https://orxztbehpmnslfmmayev.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service-role-key from Supabase dashboard> \
node scripts/seed-staging.mjs
```

The service-role key is on the Supabase dashboard under **Project Settings → API → service_role**.

The seed refuses to run against any URL that does not contain `orxztbehpmnslfmmayev`. Pointing it at a production URL exits non-zero before connecting.

After the seed runs, credentials are written to `scripts/.staging-credentials.local.txt` (gitignored). Open that file for the access codes and passwords.

---

## 3. Run the guard test

Verifies the production-safety guard fires:

```bash
node scripts/seed-staging.test.mjs
```

Expected output: 7 assertions, all passing.

---

## 4. Run the apps locally against staging

Both apps already have `.env.local` files pointing at staging. Start each from its own directory:

```bash
# Menu (customer menu + waiter app) — port 3000 by default
cd menu-next && npm run dev

# Admin dashboard — port 3001 by default (check package.json if different)
cd admin-next && npm run dev
```

### Waiter app URLs (local)
- Ichiban Staging: `http://localhost:3000/ichiban-staging/waiter`
- The Staghorn:    `http://localhost:3000/staghorn-staging/waiter`

The waiter app shows a code-entry screen. Enter an access code from `scripts/.staging-credentials.local.txt` (e.g. `STG-1001`). The slug field is optional but avoids ambiguity if two venues happen to share a code.

### Admin dashboard URL (local)
`http://localhost:3001` — log in with the owner email and password from `scripts/.staging-credentials.local.txt`.

---

## 5. Apply new migrations to staging

New migrations go to staging first. With the CLI linked to staging:

```bash
supabase db push
```

Verify the migration list before and after:

```bash
supabase migration list
```

After confirming staging is healthy, re-link to production and push there.

---

## 6. Deploy edge functions to staging

Edge functions are deployed independently of migrations. To deploy one:

```bash
supabase functions deploy <function-name> --project-ref orxztbehpmnslfmmayev
```

To deploy all at once:

```bash
for fn in supabase/functions/*/; do
  supabase functions deploy "$(basename "$fn")" --project-ref orxztbehpmnslfmmayev
done
```

The staging project needs these secrets set for functions that use `SB_URL` / `SB_SERVICE_ROLE_KEY`:

```bash
supabase secrets set \
  SB_URL=https://orxztbehpmnslfmmayev.supabase.co \
  SB_SERVICE_ROLE_KEY=<service-role-key> \
  --project-ref orxztbehpmnslfmmayev
```

`waiter-login` and `create-waiter` are already deployed and have secrets set.

---

## 7. Vercel staging deployment (manual setup — owner to complete)

The Vercel side is not yet configured. The following steps must be done by hand.

### Environment variables

Set these on each Vercel project, scoped to the **Preview** environment (and optionally a named staging branch):

#### menu-next (customer menu + waiter app)

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://orxztbehpmnslfmmayev.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | *(staging anon key from Project Settings → API)* |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | *(VAPID public key — can share the same key as production or generate a staging pair)* |
| `NEXT_PUBLIC_SENTRY_DSN` | *(optional — omit to disable Sentry on staging)* |

#### admin-next (owner dashboard)

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://orxztbehpmnslfmmayev.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | *(staging anon key)* |
| `NEXT_PUBLIC_SENTRY_DSN` | *(optional)* |

### Automatic branch deployment

Create a branch named `staging` (or any name). In each Vercel project's **Settings → Git → Branch deployments**, add that branch so pushes to it trigger an automatic deploy using the Preview environment variables above. The Preview environment variables already apply to all branch deployments other than production.

No other Vercel configuration is needed; the Next.js framework settings stay the same as production.

---

## 8. Seed data reference

| Entity | Identifier | Notes |
|---|---|---|
| Owner | `staging-owner@virtualwaitress.internal` | Dashboard login |
| Venue 1 | slug `ichiban-staging` | Menu: starters, mains, drinks |
| Venue 2 | slug `staghorn-staging` | Menu: food, drinks |
| Venue 1 Waiter A | access code `STG-1001` | Name: Alice |
| Venue 1 Waiter B | access code `STG-1002` | Name: Bob |
| Venue 1 Manager | email `stg-mgr-v1@virtualwaitress.internal` | Dashboard login |
| Venue 2 Waiter A | access code `STG-2001` | Name: Carol |
| Venue 2 Waiter B | access code `STG-2002` | Name: Dan |
| Venue 2 Manager | email `stg-mgr-v2@virtualwaitress.internal` | Dashboard login |

Venue 1 orders: pending (table 3), preparing (table 3), ready (table 3), served unpaid (table 5), served paid/cash (table 5).

Hero slides: one live (show_until 3 months out) and one expired (show_until 1 month ago) per venue.

Unavailable items per venue: Veggie Ramen + Plum Wine (Ichiban), Mac & Cheese + Guest Ale (Staghorn).

Passwords and access codes are in `scripts/.staging-credentials.local.txt` (gitignored — not in version control).
