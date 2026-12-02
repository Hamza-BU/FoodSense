# CLAUDE.md

Guidance for Claude Code sessions working in this repository.

## Project summary

FoodSense is a mobile-first web app (installable as a PWA) that tracks what's in a household's fridge, freezer and pantry, predicts when each item will expire, sends a daily expiry alert, and suggests "use it up" recipes. Adding food should be effortless: barcode scan, receipt photo, or fridge photo. Households share one inventory in real time.

## Tech stack

- Next.js (App Router) + TypeScript
- Tailwind CSS + shadcn/ui
- Supabase (Auth, Postgres, Realtime, Storage)
- Drizzle ORM
- html5-qrcode (barcode scanning)
- Open Food Facts API (product data)
- USDA FoodKeeper data (shelf-life rules)
- Claude API (receipt parsing, recipes)
- Inngest (background jobs)
- Web Push (notifications)
- Resend (email)
- Recharts (charts)
- Vercel (hosting)

## Working rules

- **Build in small steps.** Do one focused change at a time; don't scaffold ahead of what's asked.
- **Mobile-first UI.** Design for phone screens first, then scale up.
- **TypeScript strict.** Keep `strict` mode on; avoid `any`.
- **Never commit secrets.** Keys go in `.env.local` (git-ignored); add variable names (no values) to `.env.example`.
- **Run lint + build before saying a step is done.** Both must pass.

## Commands

```bash
npm run dev     # start the dev server (Turbopack) at http://localhost:3000
npm run build   # production build
npm run lint    # run ESLint
npm run start   # serve the production build (run `npm run build` first)
npm test        # run unit tests once (Vitest)
npm run inngest:dev  # local Inngest dev server (UI at http://localhost:8288), pointed at /api/inngest
npm run icons   # regenerate the app icons from assets/icon.svg (commit the output)
```

## Project structure

- `src/app/page.tsx`: public landing page.
- `src/app/(app)/`: route group for the logged-in app. The parentheses keep it out of the URL (`/inventory`, not `/app/inventory`). Its `layout.tsx` provides the top header and the fixed bottom tab bar, inside a narrow centered column (`max-w-md`). Tab routes: `inventory`, `add`, `recipes`, `insights`.
- `src/components/ui/`: shadcn/ui components (generated; add more with `npx shadcn@latest add <name>`, and avoid hand-editing them).
- `src/components/`: our own components (e.g. `bottom-nav.tsx`).
- `src/lib/utils.ts`: the `cn()` class-name helper.
- `src/lib/supabase/`: Supabase clients (built on `@supabase/ssr`), plus `admin.ts` (secret-key client, background jobs only).
- `src/proxy.ts`: Next 16 request interceptor (formerly `middleware.ts`); refreshes the Supabase session on every non-static request.
- `src/db/index.ts`: Drizzle client (`db`). **Server-only** (guarded by `import "server-only"`).
- `src/db/schema/`: Drizzle table definitions, one file per area, re-exported from `src/db/schema/index.ts`.
- `drizzle/`: generated SQL migrations + snapshots. Commit them; don't hand-edit them.
- `src/lib/invite-code.ts`: `generateInviteCode()` for household invite codes.
- `src/app/(auth)/`: route group for `/login` and `/signup` (centered layout, outside the app shell). `actions.ts` holds the auth server actions (including `signInWithGoogle`).
- `src/app/auth/callback/route.ts`: OAuth callback (exchanges the code for a session). `src/components/google-sign-in.tsx`: "Continue with Google" button + "or" divider.
- `src/lib/barcode.ts`: `normalizeBarcode()` (barcode validation + canonical form). `src/lib/category-mapping.ts`: `mapOffCategories()`. `src/lib/open-food-facts.ts` (server-only): OFF client. `src/lib/products.ts` (server-only): products cache. `src/lib/barcode-actions.ts`: `lookupBarcode` server action.
- `src/lib/plu.ts` (server-only): produce PLU code lookups (`plu_codes` table, `src/db/schema/plu-codes.ts`).
- `src/components/barcode-scanner.tsx`: camera barcode scanner (client only, loaded with `next/dynamic` + `ssr: false` from `/add/barcode`).
- `src/components/barcode-lookup-flow.tsx`: reusable barcode → lookup → prefilled add form. `src/app/(app)/add/barcode/`: the Scan barcode page.
- `src/lib/urls.ts`: `safeNextPath()` (open-redirect guard), `originFrom()` (site origin for OAuth redirects), login error codes. Tested in `urls.test.ts`.
- `src/lib/auth.ts`: `getCurrentUser()` / `requireUser()` for server code.
- `src/components/app-header.tsx`: (app) header contents (server) and the household gate. Renders `household-switcher.tsx` (client Sheet) + display name + `log-out-button.tsx` (form POST to `/auth/logout`).
- Error pages: `src/app/(app)/error.tsx` (page errors, inside the app shell), `src/app/error.tsx` (incl. the (app) layout), `src/app/global-error.tsx` (root layout; own `<html>`), all rendering `ErrorState` (`src/components/error-state.tsx`: "Something went wrong", Try again = Next's `retry()`, Go to inventory; never shows the error text). `src/app/not-found.tsx` for unknown URLs and `notFound()`.
- `src/components/centered-shell.tsx`: centered layout shared by `(auth)` and `/onboarding`.
- `src/components/form-parts.tsx`: `Field`, `FormMessage`, `SubmitButton` form helpers.
- `src/app/onboarding/`: create or join a household (logged-in only, outside the tab layout).
- `src/app/(app)/household/`: household settings (rename, invite code, members, leave). Not a bottom tab; reached from the household switcher.
- `src/lib/household.ts`: household data access (`getActiveHousehold`, `requireActiveHousehold`, `getMembership`, …).
- `src/lib/household-actions.ts`: household server actions.
- `src/lib/expiry.ts`: pure expiry/date functions (usable anywhere). `src/lib/expiry-server.ts`: `getShelfLifeDays()` (server-only, reads the db).
- `src/lib/expiry-status.ts`: days-until-expiry, list grouping and badge labels (pure, takes `today`).
- `src/hooks/use-today.ts`: `useToday()`, the device's local date in client components (null until hydrated).
- `src/lib/inventory.ts`: inventory data access (server-only). `src/lib/inventory-actions.ts`: add + edit item server actions.
- `src/lib/item-actions.ts`: actions on an existing item (used, used some, wasted, move, delete, undo). `src/lib/item-access.ts` (server-only): `getItemForUser()` and the version-checked `updateItemVersioned()` / `deleteItemVersioned()`. `src/lib/item-math.ts`: pure quantity/price/undo maths.
- `src/components/item-form.tsx`: the item form, shared by add (`/add/manual`) and edit (`/inventory/[id]/edit`); also exports `LocationPicker`.
- `src/db/constants.ts`: dependency-free values (`ITEM_UNITS`) that client components can import. Client code must not import values from `@/db/schema` (it pulls in Drizzle); `import type` is fine.
- `src/components/storage-locations.ts`: fridge/freezer/pantry labels and icons.
- `src/app/(app)/add/`: the add hub (`page.tsx`) and `manual/` (manual add form).
- `src/app/(app)/inventory/`: the inventory page. `inventory-list.tsx` (`InventoryView`: sticky controls, summary, sections, rows), `inventory-controls.tsx` (search, view switcher, location chips), `item-sheet.tsx` (item details + actions) and `[id]/edit/`.
- `src/lib/inventory-view.ts`: pure view logic for `/inventory` (URL params, `escapeLike`, `matchesSearch` / `filterItems` / `countByLocation`, `groupByLocation`, `groupByCategory`, `summarizeItems`). Tested in `inventory-view.test.ts`.
- Realtime: `src/hooks/use-household-realtime.ts` (`useHouseholdRealtime`, the channel subscription) and `src/lib/inventory-live.ts` (pure: parsing broadcasts, `applyChange` with the version check, `optimisticChange`, `describeChange`; tested in `inventory-live.test.ts`). SQL in `drizzle/0011_household_realtime.sql`.
- `src/inngest/client.ts`: the Inngest client. `src/inngest/events.ts`: typed events sent from request code (`receipt/uploaded`). `src/inngest/functions/`: background functions (listed in `index.ts`). `src/app/api/inngest/route.ts`: serves them.
- Receipts: `src/app/(app)/add/receipt/` (upload page + `[id]/` status and review page: `receipt-status.tsx`, `receipt-review.tsx`), `src/lib/receipt-actions.ts` (upload/status server actions), `src/lib/receipt-review-actions.ts` (`confirmReceipt`), `src/lib/receipt-review.ts` (pure: confirm payload, review inputs, accuracy), `src/lib/receipt-keys.ts` + `src/lib/receipt-corrections.ts` (pure: line keys, applying/planning corrections), `src/inngest/functions/receipt-images.ts` (photo deletion), `src/lib/receipts.ts` (pure, shared), `src/lib/receipts-server.ts` (request-side data access), `src/lib/receipt-processing.ts` (job-side helpers), `src/lib/receipt-ai/` (AI providers), `src/lib/image-resize.ts`, `src/inngest/functions/parse-receipt.ts`, `src/db/schema/receipts.ts`.
- Recipes: `src/app/(app)/recipes/` (`page.tsx` list, `[id]/page.tsx` recipe, `recipe-parts.tsx`, `refresh-button.tsx`), `src/lib/recipes/` (`ingredient-name.ts`, `score.ts`, `recipe-text.ts`, `spoonacular-parse.ts`, `types.ts`: pure and tested; `spoonacular.ts` client and `recipes-server.ts` caching: server-only; `recipe-actions.ts`: Refresh), `src/db/schema/recipes.ts`.
- `src/lib/digest.ts`: pure digest logic (timezones, notify hour, payload, message text). `src/lib/digest-server.ts` (server-only): finding due users, creating digests, `deliverDigest()`, `getLatestDigest()`.
- `src/components/timezone-sync.tsx` + `src/lib/profile-actions.ts` (`saveTimezone`): saves the browser's timezone to the profile.
- Push: `src/lib/push.ts` (pure: payloads, should-send decision, alert hours), `src/lib/push-server.ts` (server-only: `sendPushToUser`, VAPID), `src/lib/push-actions.ts` (subscribe/unsubscribe, alert time, test push), `src/app/(app)/settings/` (the /settings page).
- PWA: `src/app/manifest.ts`, `public/sw.js`, `src/app/offline/`, `src/components/service-worker-registrar.tsx`, `src/components/install-app.tsx` + `src/lib/pwa-install.ts`, `src/lib/brand.ts` (name, theme colour). Icons: `assets/icon.svg` (+ `assets/badge.svg` for the notification badge) → `scripts/generate-icons.mjs`.
- `src/hooks/use-local-storage-flag.ts`: a per-device true/false flag (banner dismissals).
- `src/db/seed.ts`: seeds categories and shelf-life rules (`npm run db:seed`).
- Unit tests live next to the code as `*.test.ts` (Vitest; config in `vitest.config.mts`).

## Supabase

Which client to use:

- **Server Components, Route Handlers, Server Actions** → `import { createClient } from "@/lib/supabase/server"` (async: `const supabase = await createClient()`). Create one per request; never cache it in a module variable.
- **Client Components** (`"use client"`) → `import { createClient } from "@/lib/supabase/client"` (sync, singleton).
- **Proxy only** → `updateSession()` in `src/lib/supabase/proxy.ts`. Don't use it elsewhere.
- **Background jobs only** → `createAdminClient()` from `@/lib/supabase/admin` (`server-only`, uses `SUPABASE_SECRET_KEY`, bypasses ALL RLS including Storage). **RULE: never use it in Server Components, Server Actions, Route Handlers or client code.** Request code uses the user's own client, so RLS/Storage policies apply. In a job, scope everything from the row (e.g. the receipt's own `household_id` / `storage_path`), never from event data.

Rules:

- To check who's logged in on the server, use `supabase.auth.getClaims()`, never `getSession()`.
- `src/lib/supabase/env.ts` reads the env vars and throws a clear error if one is missing.

Env vars (in `.env.local`; names listed in `.env.example`), found in the Supabase dashboard under Project Settings → API Keys:

- `NEXT_PUBLIC_SUPABASE_URL`: project URL, `https://<project-ref>.supabase.co`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: publishable key (`sb_publishable_...`)
- `OFF_USER_AGENT` (server only): User-Agent for Open Food Facts, `"FoodSense/0.1 (your-contact-email)"`. OFF requires an app name and contact; never hard-code a real email. Empty = barcode lookups report "unavailable".
- `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` (production only): Inngest keys. Leave empty locally; `npm run dev` uses the Inngest dev server.
- `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (server only, never `NEXT_PUBLIC_`), `VAPID_SUBJECT` (`mailto:…`): Web Push keys. Generate a pair once with `npx web-push generate-vapid-keys`; changing them invalidates every saved subscription. The public key is inlined at build time, so rebuild after setting it.
- `NEXT_PUBLIC_SITE_URL` (optional): the site's public URL, used for OAuth redirects. Empty = taken from the request (fine for localhost and Vercel); set it in production.
- `SUPABASE_SECRET_KEY` (server only, never `NEXT_PUBLIC_`): `sb_secret_...` (Project Settings → API Keys → Secret keys). Only the admin client reads it.
- `GEMINI_API_KEY` (server only): Google AI Studio API key for receipt reading. On the free tier Google may use the requests (receipt photos) to improve its products; a billing-enabled key doesn't.
- `GEMINI_RECEIPT_MODEL` (optional): Gemini model id; empty = `gemini-3.1-flash-lite` (`DEFAULT_GEMINI_RECEIPT_MODEL` in `receipt-ai/models.ts`; stable, image input, free tier). Measured on a real receipt: 3.1-flash-lite ~5 s, 3.6-flash ~11 s, 3.5-flash ~41 s, 3.5-flash-lite 64–81 s (too slow despite being newer). Re-measure before changing the default.
- `GEMINI_RECEIPT_FALLBACK_MODELS` (optional): models tried in order when the main one is overloaded (503) or unreachable, comma-separated; empty = `gemini-3.6-flash`, `none` = no fallback (`geminiModelChain()` in `receipt-ai/models.ts`).
- `SPOONACULAR_API_KEY` (server only, never `NEXT_PUBLIC_`): Spoonacular key for recipe suggestions (https://spoonacular.com/food-api/console). Empty = /recipes says "Recipe suggestions aren't set up yet".
- `RECEIPT_AI_PROVIDER` (optional): which receipt AI provider to use; empty = `gemini` (the only one so far).

## Auth (Supabase email + password)

- **Log out** is a route handler, `POST /auth/logout` (`src/app/auth/logout/route.ts`), called by a plain HTML form in `log-out-button.tsx`. That's deliberate: a full-page form submit can't get stuck behind the client router the way a server action can. Keep it a plain form.
- **Server actions** in `src/app/(auth)/actions.ts`: `signUp`, `logIn`. They validate input with zod on the server and use the server Supabase client. Supabase errors are mapped to plain-language messages in `friendlyAuthError()`. The forms call them via `useActionState`.
- **Route protection** lives in `updateSession()` (`src/lib/supabase/proxy.ts`), run by `src/proxy.ts` on every request:
  - Logged-out visitors to `PROTECTED_PREFIXES` (`/inventory`, `/add`, `/recipes`, `/insights`) → `/login`. **Add every new (app) section to that list**: route groups aren't in the URL, so the proxy can't see them.
  - Logged-in visitors to `/login` or `/signup` → `/inventory`.
  - Redirects copy over refreshed auth cookies and no-cache headers.
- **The proxy isn't the only check.** Server Actions and Route Handlers must re-check the user themselves (`requireUser()`), because a proxy matcher can silently stop covering a route.
- **In server code**, use `getCurrentUser()` (returns `{ id, email }` or `null`) or `requireUser()` (redirects to `/login`) from `@/lib/auth`. Both verify the JWT with `getClaims()`; never use `getSession()` on the server. They're deduped per request with React `cache()`, and call `await connection()` first: Supabase reads `Date.now()` to check token expiry, which Cache Components rejects during prerendering unless the work is marked request-time.
- **Cache Components is on**, so any component that calls these (i.e. reads cookies) must render inside a `<Suspense>` boundary. Keep session reads out of a layout's top level; put them in a child component (see `UserMenu` in the app layout and `HomeActions` on `/`).
- **Continue with Google (OAuth, PKCE)**: the button on `/login` and `/signup` posts to the `signInWithGoogle` server action, which calls `signInWithOAuth({ provider: "google", options: { redirectTo } })` with the server client (that stores the PKCE code verifier in a cookie) and redirects to Google. `redirectTo` is `<origin>/auth/callback?next=<path>`, where the origin comes from `originFrom()` (`NEXT_PUBLIC_SITE_URL`, else the request's X-Forwarded-Host/Host), never hard-coded. Every `<origin>/auth/callback` must be in Supabase → Authentication → URL Configuration → Redirect URLs.
- **Callback** `GET /auth/callback` (`src/app/auth/callback/route.ts`): `exchangeCodeForSession(code)` sets the session cookies, then redirects to `next`. On any failure (no code, user cancelled, exchange error) it redirects to `/login?error=oauth`, which the login page maps to "Google sign-in didn't work. Please try again." Only known codes are mapped (`loginErrorMessage`); never echo `?error` text. The proxy doesn't block `/auth/callback` (it's neither protected nor a logged-out-only page). New Google users have no household, so the (app) layout sends them to `/onboarding` as usual.
- **Safe redirects: never redirect to a `next` (or any user-supplied path) without `safeNextPath()`.** It only allows relative paths starting with a single `/` (no `//`, no backslashes, no control characters, no full URLs) and falls back to `/inventory`.
- **Profiles are created by a database trigger.** `handle_new_user()` (migration `drizzle/0001_profile_on_signup.sql`, `SECURITY DEFINER`, `search_path = ''`) runs after each insert into `auth.users` and creates the `public.profiles` row. `display_name` is the first non-empty of `display_name` (our sign-up form's `options.data.display_name`), `full_name`, `name` (Google), or the part of the email before `@`, capped at 50 characters (`drizzle/0005_google_display_name.sql`). The trigger only runs for new `auth.users` rows: a Google identity linked to an existing account keeps the existing profile. Don't insert profiles from app code.

## Households

A user can belong to several households. Each has one or more owners and any number of members (`household_members.role`).

**Active household:**

- The selected household id is stored in an httpOnly cookie, `active_household_id`. Only server actions write it, via `setActiveHouseholdCookie()`.
- `getActiveHousehold()` reads the cookie and **verifies membership** in the database. If the cookie is missing or stale, it falls back to the most recently joined household, and returns `null` if the user has none. It's deduped per request.
- `requireActiveHousehold()` does the same, but redirects to `/login` (no user) or `/onboarding` (no household).
- The (app) layout's header (`AppHeaderContent`) calls `requireActiveHousehold()`, so every app page is gated. Pages that load household data should call it themselves too, inside `<Suspense>`.

**Security rule: every household-scoped query and mutation must check membership on the server.**

- Get the user from the session (`requireUser()`), never from the client.
- Treat any household id from the client as untrusted until `getMembership(userId, householdId)` returns a row. Check `role === "owner"` for owner-only actions (rename, new invite code).
- Our Drizzle client bypasses RLS, so this check is the only protection. Scope every query by a verified household id.
- Validate input with zod. Use `db.transaction()` when several rows change together (create household + owner, leave + ownership transfer).

Other rules:

- Invite codes come from `generateInviteCode()`. Inserts retry on unique-code collisions. Join input is trimmed, has spaces removed and is uppercased.
- Leaving: the last member out deletes the household. This is also enforced in the database: the `on_household_member_deleted` trigger (`drizzle/0003_delete_empty_households.sql`) deletes a household when its last `household_members` row goes, and promotes the longest-standing member when the last owner's row goes. So deleting a user's account follows the same rules as leaving. If the only owner leaves, the longest-standing member becomes owner (the household row is locked `FOR UPDATE` during this).

## Database (Drizzle)

- **The db client is server-only.** Import `db` from `@/db` only in Server Components, Route Handlers, Server Actions and background jobs, never in Client Components. It connects as the database owner, so it **bypasses RLS**: always scope queries to the current user/household yourself.
- Schema lives in `src/db/schema/`. Add new tables in a file there and re-export it from `index.ts`.
- Supabase's `auth.users` is referenced via `authUsers` from `drizzle-orm/supabase`. Never re-export it from the schema index, so drizzle-kit never touches the auth schema. `drizzle.config.ts` also limits drizzle-kit to the `public` schema.
- RLS is enabled on every table (`.enableRLS()`) with **no policies on our tables**, so clients can't read or write them through the Data API. The only policy is the realtime one on `realtime.messages` (see "Realtime"). Don't add insert/update/delete policies: all writes go through server actions.
- Timestamps: `timestamp(..., { withTimezone: true }).notNull().defaultNow()`.
- **Every new foreign key to `profiles` (or `auth.users`) needs an explicit on-delete rule.** Use `onDelete: "cascade"` when the row belongs to the user (memberships), or `onDelete: "set null"` on a nullable column when the row outlives them (e.g. `households.created_by`). Never leave the default (`no action`): it makes deleting that user's account fail.

Migration workflow (never use `drizzle-kit push`):

1. Edit the schema in `src/db/schema/`.
2. `npm run db:generate -- --name <short_description>`: writes a SQL file to `drizzle/`. Review it.
3. `npm run db:migrate`: applies pending migrations to Supabase.
4. Commit the schema change and the migration files together.

`npm run db:studio` opens Drizzle Studio to browse data.

`npm run db:remap-products` re-runs `mapOffCategories()` on cached Open Food Facts products (from their stored `off_categories`) and updates `category_slug` where the result changed; it never touches `source = user` products and keeps the current category when the mapping finds nothing. Run it after changing `category-mapping.ts` (and after `db:seed` if categories were added).

`npm run db:seed` upserts reference data (categories + shelf_life_rules) from `src/db/seed.ts`. Safe to re-run; run it after migrating. To change a shelf life, edit the seed and re-run it. The seed makes its own connection (`DIRECT_URL`, else `DATABASE_URL`) because `@/db` is server-only.

Env vars (Supabase dashboard → Connect):

- `DATABASE_URL`: Transaction pooler, port 6543. Used by the app (`prepare: false` is required).
- **RULE: every postgres.js client that can reach the transaction pooler sets `max_pipeline: 1`** (`src/db/index.ts`, `seed.ts`, `remap-products.ts`). Supabase's Supavisor (before 2.10) answers only the FIRST of several queries pipelined on one connection; the rest hang forever. postgres.js pipelines (default up to 100 per connection) whenever more queries are in flight than connections, e.g. a burst of parallel renders when the app's tabs are prefetched. The hung queries tie up pooler connections, every DB query then fails (`57014` statement timeout), and pages reload endlessly in dev. Measured: 2 queries on 1 connection → 1 hangs; with `max_pipeline: 1` → 60 queries on 10 connections all fine; the session pooler (`DIRECT_URL`) is unaffected. The app client also sets `query_timeout: 20` (seconds) so a pooler that stops answering can't hang a request. The dev server keeps its client across hot reloads (`globalForDb`), so restart it after changing these options.
- `DIRECT_URL`: Session pooler, port 5432. Used by drizzle-kit for migrations.
- Theme colors are shadcn CSS variables in `src/app/globals.css`. The primary color is the brand green.

## Inventory

Tables (`src/db/schema/inventory.ts`):

- `categories`: reference data, keyed by `slug` (e.g. `dairy`). 21 categories; keep the list short (about 20–22) and `other` last (sort order follows the seed list). Oils & vinegars, Baking and Spices & herbs are separate from Sauces & spreads. Has a `default_location` and an `avg_price_cents` (for waste estimates). Filled by the seed.
- `shelf_life_rules`: days per (category, location), unique on that pair. Starter values from USDA FoodKeeper (`source = "USDA FoodKeeper (approx.)"`), conservative where unsure.
- `inventory_items`: a household's food. `status` is `active` / `used` / `wasted`; items aren't deleted when eaten or binned, their status changes. `expiry_date` is always set. `version` starts at 1; bump it on every edit (for resolving conflicting edits later). `unit` is text, limited by a check constraint to `ITEM_UNITS`. `category_slug` is `on delete restrict`.
- `item_events`: **the history and waste log** (added, used, partly_used, wasted, moved, edited). Feeds the waste dashboard and adaptive predictions. Every change to an item should write an event. Each row stores a snapshot of the item (name, category, quantity, unit, location, price), so it survives the item being deleted (`item_id` is set null). `category_slug` there is a plain value, not a foreign key, for the same reason. Moves also fill `from_location` / `to_location`.
- Enums: `storage_location` (fridge, freezer, pantry), `item_status`, `expiry_source` (predicted, printed, manual), `item_event_type`.
- Like every household-scoped table, queries on `inventory_items` and `item_events` must be scoped by a membership-verified household id.

**Dates** (`purchase_date`, `expiry_date`) are calendar dates: `"YYYY-MM-DD"` strings end to end (Drizzle `date` with `mode: "string"`). Never convert them to `Date` objects; use the helpers in `src/lib/expiry.ts` (`addDays`, `minDate`, `today(timeZone)`). Pass the user's timezone to `today()`, since the server runs in UTC.

**How expiry is predicted** (`src/lib/expiry.ts`):

- New item: `predictExpiryDate()`. A printed date wins (`expiry_source = printed`); otherwise `purchase_date + days` (`predicted`). If the user types a date, store it as `manual`.
- `days` comes from `resolveShelfLifeDays()` in `src/lib/expiry.ts`, the one function both the add form's preview and the server (`getShelfLifeDays()` in `src/lib/expiry-server.ts`) use, so they always agree. With a rule for the category + location, it uses that. With no rule (the location doesn't suit the food, e.g. raw meat in the pantry): `PERISHABLE_CATEGORIES` get 0 days (expires on the purchase date), other categories get their shortest rule in any location. `FALLBACK_SHELF_LIFE_DAYS` (3 fridge, 90 freezer, 30 pantry) applies only to a category with no rules at all.
- Unsuitable locations aren't blocked: the add form shows a warning under the location control with a one-tap "Move to <default location>" button. A printed date still wins over everything.
- Moving: `expiryAfterMove()`. Into the freezer, the clock restarts at today + freezer days (unless the item has already expired, which keeps its date). Any other move gives today + the new location's days, capped at the current expiry, so a move never makes food look fresher.

**The server always recomputes expiry.** Any action that saves an expiry date gets the shelf-life days itself (`getShelfLifeDays`) and calls `predictExpiryDate()` / `expiryAfterMove()` on the server. A date the client works out (like the add form's live preview) is only for display: it's never sent to the server or trusted. The only client dates the server stores are ones the user entered: the purchase date and a printed date.

## Adding items and the inventory list

- `/add` is a hub linking to "Add manually" (`/add/manual`), "Scan barcode" (`/add/barcode`) and "Scan receipt" (`/add/receipt`).
- `/add/manual`: a server component loads the categories, the shelf-life table and the household members, and passes them to the client `ItemForm` (`mode="add"`). Choosing a category sets the location to its `default_location` unless the user already picked a location. The form previews the predicted expiry live from the passed-in rules (or the "printed date" toggle's date).
- `addInventoryItem` (`src/lib/inventory-actions.ts`): `requireUser()`, zod validation, `requireActiveHousehold()` (rejects the submit if the form's household isn't the active one any more), checks the category exists and the owner is a household member, recomputes the expiry, then inserts the `inventory_items` row and an `added` `item_events` row in one transaction, and calls `revalidatePath("/inventory")`. Field errors come back per field; prices are entered in dollars and stored as cents.
- The form submits through `onSubmit` + `startTransition`, not `action={...}`: React resets a form after a form action, which breaks controlled selects and date inputs.
- `/inventory`: the server loads active items for the active household, sorted by `expiry_date`, and the client groups them for the current view. Default view "Expiring soon": Expired, Today, Tomorrow, This week = 2–7 days, Later. Badges: red = expired/today, amber = 1–3 days, neutral otherwise.

## Inventory views, filters and search

- **The view lives in the URL**: `/inventory?view=expiring|location|category&loc=fridge|freezer|pantry&q=milk`. No params = "Expiring soon", all locations, no search. Defaults are left out of the URL. Parse with `parseInventoryParams()` and build links with `inventoryHref()` (`src/lib/inventory-view.ts`); don't hand-build these URLs.
- The page reads `searchParams` inside `<Suspense>` (Cache Components) and passes `q` to `getActiveItems(householdId, { q })`. **Search runs in the database query**: ILIKE on the item name or category name, with the input escaped by `escapeLike()` (`%`, `_` and `\` match literally), always scoped to the household and `status = 'active'`. Every location is returned: **the location filter and the chip counts are client-side** (`filterItems`, `countByLocation`), so they stay correct as realtime changes arrive. `matchesSearch()` is the same search rule in JS, used for realtime changes; keep it and the SQL in step.
- Grouping is client-side and pure: `groupByExpiry` (expiry-status.ts), `groupByLocation` (Fridge, Freezer, Pantry), `groupByCategory` (categories' `sort_order`). Empty sections are hidden; items are sorted by expiry inside each section. Every view uses the same row component and item sheet.
- Controls (`inventory-controls.tsx`) never hold view state: each change calls `navigate()`, which does `router.push` (view, chips, starting/clearing a search) or `router.replace` (refining a search; debounced 250 ms) inside a transition, so the current list stays (dimmed) while the server renders the next one.
- The controls stick under the header (`top: 3rem + 1px + safe area`, `z-20`, below the header's `z-30` and the tab bar's `z-40`). The list has bottom padding so the floating "+" button never covers the last row.
- **"Today" is the device's date, not the server's.** Anything that depends on today (grouping, badges, default purchase date, the expiry preview) runs in a client component using `useToday()`, and renders a skeleton until hydration. Date logic takes `today` as a parameter so it's testable.

## Item actions

Tapping a row in `/inventory` opens a bottom sheet (`item-sheet.tsx`) with the item's details and actions. All actions are server actions in `src/lib/item-actions.ts` (edit is `editInventoryItem` in `inventory-actions.ts`):

- **Used it all**: status → `used`, event `used`.
- **Used some**: takes an amount (> 0, ≤ quantity). Reduces the quantity, event `partly_used`. If nothing is left, status → `used`.
- **Wasted**: all of it, or an amount. Event `wasted` with an estimated price (`estimateWasteCents`: the item's `price_cents`, else the category's `avg_price_cents`, scaled by the share wasted). All of it → status `wasted`.
- **Move**: new location; expiry from `expiryAfterMove()` with `getShelfLifeDays()` (recomputed on the server; the client sends its local `today`, accepted within a day of UTC). Event `moved` with `from_location` / `to_location`.
- **Edit**: `/inventory/[id]/edit`, the item form in edit mode. Expiry follows `expiryAfterEdit()` (shared by the form preview and the server): a typed expiry date → `manual` (users can always override); otherwise a change of category, location or purchase date recomputes it, unless it's `printed`. Event `edited`.
- **Delete is for mistakes, not waste.** It hard-deletes the item and writes no event, so it never counts as waste. Earlier events keep their snapshot (`item_id` becomes null). To log thrown-away food, use Wasted.
- **Undo**: Used it all, Used some, Wasted and Move return an `UndoToken`; the toast's Undo button (5 seconds) calls `undoItemAction`, which restores the previous values and deletes the event. Only the user who did it, within 10 minutes, and only if the version still matches.

Rules for item data:

- **Every change to an existing item goes through `updateItemVersioned()` / `deleteItemVersioned()`** (`src/lib/item-access.ts`). The client sends the `version` it last saw; the update only matches `WHERE id = ? AND version = ?`, and bumps `version`. If nothing matched it throws `VersionConflictError` (rolling back the transaction), and the action returns "Someone else just changed this item. Refreshing…" with `conflict: true`; the client then refreshes. Never update `inventory_items` directly.
- **RULE: every item write sets `updated_by` and bumps `version`.** Both helpers take the acting `userId`: updates set `updated_by`; deletes set the transaction-local `foodsense.actor_id`, which the realtime trigger puts in the broadcast. Inserts set `updated_by` (= `created_by`) themselves. Realtime depends on it: an update that doesn't bump `version` isn't broadcast, and clients ignore versions they've already seen.
- Every item action loads the item with `getItemForUser(userId, itemId)`, which checks membership of the item's **own** household. Never take a household id from the client.
- The item change and its `item_events` row are written in one `db.transaction()`. Event `quantity` / `price_cents` are the amount the event is about (e.g. how much was wasted and its estimated value); for other events they're the item's.
- `price_cents` on an item is the value of what's **left**: partial use/waste scales it down with the quantity (`takeAmount`). Used-up or wasted items keep their last quantity; the events record what happened.
- After each action the server calls `revalidatePath("/inventory")`.
- The tab bar reads `usePathname()`, which is request data on dynamic routes like `/inventory/[id]/edit`, so the layout renders it inside `<Suspense>` (fallback: `BottomNavTabs` with no tab highlighted). Read `params` inside `<Suspense>` too.
- Don't name server actions `use…`: the hooks lint rule treats them as hooks.
- The edit page keys `ItemForm` by `version` (so a conflict reloads fresh values). A successful save also bumps the version and remounts the form, so react to an edit's result inside the `useActionState` action itself (toast + `router.push("/inventory")`), never in a `useEffect` on the state.

## Realtime (shared inventory)

A change on one member's phone shows on the others' in under a second. Supabase Realtime **Broadcast from the database** (Supabase's recommended approach for scale and security), not Postgres Changes.

- **Channel**: one private channel per household, topic `household:<household_id>`. Only receiving; clients never send on it.
- **Trigger** (`drizzle/0011_household_realtime.sql`): `broadcast_inventory_item_changes`, AFTER INSERT/UPDATE/DELETE on `inventory_items`, runs `broadcast_inventory_item_change()`, which calls `realtime.broadcast_changes()`. Events `INSERT` / `UPDATE` / `DELETE`; payload `{ operation, table, schema, record, old_record }` with whole rows (snake_case). Updates that don't change `version` are skipped. For deletes, `old_record.updated_by` is replaced with `foodsense.actor_id` (who deleted it). Sent only if the transaction commits.
- **Authorization**: `public.is_household_member(household_id)` (SECURITY DEFINER, `search_path = ''`, STABLE, `auth.uid()`; executable by `authenticated` only), used by the SELECT policy on `realtime.messages` "household members can receive household broadcasts": `extension = 'broadcast'` and the topic is exactly `household:<uuid>` of a household the user belongs to. There are no policies on our tables. In the dashboard, **Realtime → Settings → "Allow public access" must be off** so only private channels work. Supabase caches the policy result per connection, so a member who leaves keeps receiving until their token refreshes or they rejoin (at most an hour).
- **Client**: `useHouseholdRealtime(householdId, { onChange, onResync })` calls `supabase.realtime.setAuth()` (the user's JWT), joins the channel with `{ config: { private: true } }`, and removes it on unmount or household change (`InventoryView` is keyed by household id). `onResync` (→ `router.refresh()`) runs once when the channel rejoins after a drop and when the tab becomes visible.
- **Applying changes** (`InventoryView`, pure helpers in `inventory-live.ts`): the list is a `LiveList` (items + highest version seen per id). `applyChange()` ignores a change whose version is ≤ the one seen (deletes count as `DELETED_VERSION`, so nothing brings them back), then replaces/adds/removes the item and keeps the search applied. Location filter, chip counts, grouping and sorting are then recomputed with the usual helpers. When fresh server props arrive, changes from the last 10 s are replayed on top (`replayChanges`), in case they committed after the server render.
- **Toasts**: changes by someone else (`updated_by` ≠ me) show "Sam marked Milk as used" (`describeChange`; names from the household members the page passes in). They're **batched per person**: changes from one person within `TOAST_BATCH_MS` (1.2 s) of their first become ONE toast via `summarizeChanges()` ("Sam added 12 items", description "Milk, Eggs, Bread and 9 more"; deletes → "deleted N items", mixed → "made N changes"), so confirming a receipt doesn't fire 12 toasts. A change to the item open in the sheet still toasts at once. If the item open in the sheet changes, the sheet shows the new values (it reads the live item); if it's removed, the sheet closes, with a note in the toast.
- **Optimistic UI**: sheet actions (used, used some, wasted, move, delete) close the sheet and go through `runAction()`: `useOptimistic` applies `optimisticChange()` at once, then the server action runs. On failure (including a version conflict) React drops the optimistic change (rollback) and an error toast shows. The echo of our own change has the same version as the optimistic one, so it's never applied twice. Adding happens on `/add/*`, not on this page; the new item is in the list when you come back (revalidated) and reaches other members by realtime.

## Barcodes and the products cache

- **Normalization** (`normalizeBarcode`, `src/lib/barcode.ts`): strips spaces/dashes, validates the GS1 check digit, and returns one canonical key per product: EAN-13 and EAN-8 as they are; UPC-A (12) as 13-digit EAN with a leading 0; UPC-E (8 digits, when not a valid EAN-8) expanded to UPC-A, then the same; a GTIN-14 starting with 0 as the EAN-13 inside. Always normalize before reading or writing `products` or `inventory_items.product_barcode`.
- **`products`** (`src/db/schema/products.ts`): shared by all households, keyed by the canonical barcode. `source` = `open_food_facts` | `user`, `lookup_status` = `found` | `not_found` (not_found rows have no name). `category_slug` comes from `mapOffCategories()` (most specific OFF tag first; within a tag, rule order decides, e.g. oils before condiments; returns null rather than guessing) or the user. When it's null, the barcode form leaves the category empty, says "Pick a category" and blocks saving; the chosen category is then saved to the product (`rememberUserProduct`) so the next scan is prefilled. `inventory_items.product_barcode` links an item to its product (set null if the product is deleted).
- **Lookup order** (`lookupBarcode`, `src/lib/barcode-actions.ts`; logged-in user with an active household): 1) our table: `found` → return it; `not_found` checked within 7 days → not found; 2) otherwise Open Food Facts, and the answer is saved (`saveOffLookup`). OFF network errors, timeouts (3 s), rate limits and 5xx are **"unavailable", never "not found"**. Returns the product plus a suggested category, its default location and the predicted expiry, to prefill the form.
- **Who may overwrite what** (`src/lib/products.ts`): OFF data never overwrites a `user` product; a not-found answer never overwrites a `found` row; user input (`rememberUserProduct`, called by `addInventoryItem` when the form has a `productBarcode`) only fills a barcode with no row or a `not_found` row, so found products (from OFF or other users) are never changed by user input.
- **Open Food Facts client** (`src/lib/open-food-facts.ts`): v2 product endpoint with `fields=product_name,brands,quantity,categories_tags,image_front_small_url`, User-Agent from `OFF_USER_AGENT`. Image URLs are kept only from `https://images.openfoodfacts.org` (the only host allowed in `next.config.ts` `images.remotePatterns`). The product card renders them with `unoptimized` (they're already 200 px thumbnails; the optimizer timed out waiting on OFF) and falls back to an icon on error.
- **UI**: `/add/barcode` takes a typed barcode (the camera scanner goes in the marked slot and calls the same `startLookup`). `BarcodeLookupFlow` (render with `key={barcode}`) shows found (product card + prefilled `ItemForm`), not found ("We don't know this product yet…" + form with the barcode), or unavailable (Try again / Add manually). Saving uses `addInventoryItem`, which still recomputes the expiry on the server.

## Camera scanning

- **Detector**: the browser's native `BarcodeDetector` only when `getSupportedFormats()` includes ALL our formats (Chrome on Android, macOS; Windows Chrome/Edge lack it or report none); otherwise the `barcode-detector` ponyfill (ZXing-C++ as WebAssembly; actively maintained; works on iPhone Safari). Only product formats: `SCAN_FORMATS` = EAN-13, EAN-8, UPC-A, UPC-E. The ZXing `.wasm` is bundled from `node_modules` via `new URL(…, import.meta.url)` and served by us (`prepareZXingModule` `locateFile`), never from the default jsDelivr CDN. It's loaded up front (`fireImmediately: true`) so a load failure shows an error instead of a scanner that silently never reads.
- **Scan loop**: one `detect()` per new video frame (`requestVideoFrameCallback`, else every 150 ms), never overlapping. Camera requested at ideal 1920×1080 with continuous focus where supported. Errors in the loop are logged, never swallowed; 10 in a row stops scanning with an error message. Front-facing cameras (laptop webcams) get a mirrored preview (CSS only). In development the console logs which detector is in use, its native formats and the video resolution.
- **Accepting a read**: `normalizeScannedCode(raw, format)` (check digit; UPC-E expanded using the reported format) and `createScanConfirmer(2)`: the same valid code twice in a row. Then vibrate, stop the camera, and call the same `startLookup(code)` as the typed input.
- **RULE: always stop the camera.** `stopCamera()` stops every track and the scan loop, and runs on unmount, when the tab is hidden (`visibilitychange`, resumes when visible), on `pagehide`, and right after a successful read. Any new camera code must do the same so the camera light never stays on. Camera start is deferred a tick so React's dev double-mount doesn't open it twice.
- States: starting, scanning, needs-tap (autoplay blocked → Start button), paused, denied (how to allow + Try again), no-camera, unsupported, insecure (needs HTTPS or localhost), error. The typed input stays visible below in every state. Torch toggle when the track reports `torch` support.
- **Speed** (scan → saved under 5 s for a known product): one `lookupBarcode` call per code (deduped across dev double effects); for a cached product it runs the household check and cache read in parallel, then one query for the category + shelf-life rules. The scan form is prefilled and its Add button is sticky above the tab bar. In development the console logs `[FoodSense] scan → saved in N ms`.
- **Phone testing over a tunnel**: `next.config.ts` adds `allowedDevOrigins` and `experimental.serverActions.allowedOrigins` for `*.trycloudflare.com` **only in the dev server phase** (`PHASE_DEVELOPMENT_SERVER`); production builds don't get them.

## Produce PLU codes

- PLU codes are the numbers on fruit/vegetable stickers, not barcodes. `classifyCode()` (`src/lib/barcode.ts`) tells them apart: **4 digits, 3000–4999** = conventional produce (4011 = bananas); **5 digits starting with 9** = organic, stored and looked up as the 4-digit code with `organic = true` (94011 → 4011). The old "8" (GMO) prefix is no longer used and is rejected; any other 4- or 5-digit input is invalid. Everything else goes to `normalizeBarcode()`.
- `plu_codes` (shared by all households): `code` (4 digits), `name`, `category_slug`, `default_location` (only when it differs from the category's default, e.g. bananas, onions, potatoes, tomatoes → pantry), `source` = `seed` | `user`. `npm run db:seed` upserts ~60 common codes from the IFPS list (the official list wins over user-named rows for the same code).
- **PLU lookups never call Open Food Facts** (it doesn't have them): `lookupBarcode` checks `plu_codes` only. Found → prefill name ("Organic …" via `organicName()` for 9-prefixed codes), category, location (the code's `default_location`, else the category's), unit "item", and the predicted expiry. Not found → "We don't know this produce code yet…"; on save `addInventoryItem` (hidden `pluCode` / `pluOrganic` fields) inserts the code with `source = user` and the base name (`stripOrganic()`), with `ON CONFLICT DO NOTHING`: user input never overwrites seed rows or a code someone already named.

## Background jobs (Inngest)

- **Where**: the client is `src/inngest/client.ts` (`id: "foodsense"`). Each function is a file in `src/inngest/functions/`, added to the `functions` array in `src/inngest/functions/index.ts`. `src/app/api/inngest/route.ts` serves them (`GET`/`POST`/`PUT` from `serve()` in `inngest/next`). Inngest calls that endpoint over HTTP to run each step.
- **The proxy skips `/api/inngest`** (excluded in the `src/proxy.ts` matcher): Inngest's requests have no user session and must never be redirected. They're verified with `INNGEST_SIGNING_KEY` instead.
- **Local dev**: run `npm run dev` and `npm run inngest:dev` side by side. The client sets `isDev` when `NODE_ENV === "development"`, so it talks to the dev server (http://localhost:8288) and needs no keys. Outside `next dev` it leaves `isDev` unset, so `INNGEST_DEV=1` points a production build (`npm start`) at the dev server, e.g. to test push. The dev server UI lists functions and runs, sends events, invokes functions, and runs crons on schedule.
- **Production**: cloud mode. Set `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` (Inngest dashboard, or its Vercel integration) and sync the app's `/api/inngest` URL in Inngest.
- **Inngest v4 API**: triggers go inside the options (`createFunction({ id, triggers: [{ cron }, myEvent] }, handler)`); typed events use `eventType(name, { schema })` and `event.is(myEvent)`.
- **Step rules**: anything non-deterministic (like "now") goes inside a `step.run()` so retries and replays see the same value. Step results are JSON (a `Date` comes back as a string). Jobs use `db` directly and bypass RLS, so scope every query yourself (e.g. join `household_members` on the user).

## Daily expiry digest

- **Profile settings** (`profiles`): `timezone` (IANA name, default `"UTC"`), `notify_push` (default true), `notify_email` (default false), `notify_hour` (0–23 local hour, default 18 = 6 PM; check constraint). `TimezoneSync` (rendered by the app header on every app page, so also right after login) compares `Intl.DateTimeFormat().resolvedOptions().timeZone` with the saved value and calls `saveTimezone` only when they differ. The server validates it with `isValidTimeZone()`.
- **`notification_digests`** (`src/db/schema/notifications.ts`): `user_id` (→ profiles, cascade), `local_date`, `item_count`, `payload` (jsonb `DigestPayload`: `{ households: [{ id, name, items: [{ name, location, expiryDate }] }] }`), `created_at`, `sent_push_at` / `sent_email_at` (null until that channel has sent it). RLS on.
- **The job** (`src/inngest/functions/expiry-check.ts`, id `daily-expiry-check`): cron `0 * * * *` (every hour, on the hour), plus the event `foodsense/expiry-check.requested` for manual runs (optional `data.at`, an ISO instant, runs it "as if" at that time). Steps: `pick-time` (fixes the instant), `find-due-users` (`findDueUsers()`: the local hour per distinct timezone, then the users whose `(notify_hour, timezone)` match; unknown timezones never match), then one `digest-batch-N` step per 50 users, run in parallel. Within a batch each user is independent (`Promise.allSettled`); if any failed, the step throws and Inngest retries it. A batch that still fails is logged without stopping the others.
- **Per user** (`createDailyDigest()`): local today/tomorrow from their timezone (`localTodayAndTomorrow()`); active items in **all** their households with `today <= expiry_date <= tomorrow` (already-expired items are left out). None → nothing. Otherwise insert one digest row.
- **RULE: at most one expiry notification per user per day.** `UNIQUE (user_id, local_date)` + `INSERT … ON CONFLICT DO NOTHING RETURNING`; `deliverDigest()` is called **only when the insert returned a row**. Retries, overlapping runs and manual runs therefore never notify twice. Never deliver from code that didn't just create the row. (Consequence: if delivery throws after the insert, a retry won't redeliver. Any future resend must work from rows whose `sent_*_at` is null, never by re-inserting.)
- **Delivery**: `deliverDigest()` sends Web Push (see "Push notifications" below); email comes later and must set `sent_email_at`. The text comes from `buildDigestMessage()` (pure, `src/lib/digest.ts`): up to two names, soonest first across all households, then "and N more". Every channel must reuse it. Digests are created whatever `notify_push` / `notify_email` say (the in-app banner uses them); each channel checks its own flag.
- **In-app banner**: `/inventory` loads the user's latest digest (`getLatestDigest()`), and `DigestBanner` (`src/app/(app)/inventory/digest-banner.tsx`) shows "3 items expire soon. Use them first!" only when its `local_date` is the device's today (`useToday()`). Tapping it switches to the Expiring soon view (all locations, no search); the X dismisses it on this device (localStorage, per digest id).
- Tests: `src/lib/digest.test.ts` (notify hour across timezones and DST, local today/tomorrow, payload grouping, messages).

## PWA (installable app)

- **Manifest**: `src/app/manifest.ts` → `/manifest.webmanifest`. `start_url` `/inventory`, `display` standalone, white background, `theme_color` = `THEME_COLOR` (`src/lib/brand.ts`, the hex of `--primary`; keep them in sync).
- **Icons**: edit `assets/icon.svg` (green leaf on white), then `npm run icons` (sharp, `scripts/generate-icons.mjs`) and commit the output: `public/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (art scaled into the 80% safe zone), and the Next file-convention icons `src/app/apple-icon.png` (180×180, becomes `<link rel="apple-touch-icon">`), `src/app/icon.svg`, `src/app/favicon.ico`. PNGs inside the `.ico` must be RGBA or the build fails. After changing icons, bump `VERSION` in `sw.js` (they're cached cache-first).
- **iPhone**: root layout `metadata.appleWebApp` (capable, title, `statusBarStyle: "default"`: a normal status bar, so nothing is drawn under the clock or notch) and `viewport.themeColor`. `viewportFit: "cover"` is on, so **every fixed/sticky bar and full-height shell pads itself with `env(safe-area-inset-*)`**: the header (top), tab bar, bottom sheets, floating "+" and the sticky form bar (bottom), the centered shell and landing page (both). Do the same for any new fixed UI.
- **Install prompt** (`src/components/install-app.tsx`): `src/lib/pwa-install.ts` catches `beforeinstallprompt` as soon as the client bundle loads (and stops the browser's own infobar). `InstallAppButton` is in the household Sheet; `InstallBanner` is on `/inventory`, dismissible, remembered in localStorage (`foodsense:install-banner-dismissed`). Android/Chrome/Edge get an Install button; iPhone/iPad get "Tap the Share button, then 'Add to Home Screen'". Nothing shows when installed (`display-mode: standalone` or iOS `navigator.standalone`) or when the browser can't install.

### Service worker (`public/sw.js`)

- **Production only.** `ServiceWorkerRegistrar` (root layout) registers it only when `NODE_ENV === "production"`; under `npm run dev` it unregisters any leftover worker instead. **To test it: `npm run build` then `npm start`** (localhost counts as secure; a phone needs HTTPS, e.g. a tunnel or a Vercel preview).
- Served with `Cache-Control: no-cache, no-store, must-revalidate` (`next.config.ts` `headers()`), so a new version is picked up on the next visit. It's at the root, so its scope is `/` without `Service-Worker-Allowed`. The proxy matcher skips `sw.js` and `manifest.webmanifest`.
- **Caches**: names are `foodsense-<kind>-<VERSION>`; `activate` deletes every `foodsense-*` cache that isn't current. Bump `VERSION` to roll out a cache change.
  - Static assets (`/_next/static/*`, `/icons/*`, favicon/app icons, font files): **cache-first**. Only same-origin 200s are stored; the static cache is trimmed to the newest 300 entries.
  - Page navigations: **network-first, but pages are never stored**. If the network fails, the pre-cached `/offline` page is shown. `/offline` (and the CSS/JS/fonts in its HTML) is cached on install, fetched without cookies. It must stay static with no personal data.
- **RULE: never cache personal data.** The worker doesn't touch (no `respondWith`, so the browser handles them normally): non-GET requests (server actions are POSTs), other origins (**Supabase**, Open Food Facts), `/api/*` (**including `/api/inngest`**), `/auth/*`, requests with a `Next-Action` header (server actions), and RSC requests (`RSC` header or `?_rsc`, the client router's page data). Don't add a cache rule for anything that can hold user or household data. When in doubt, don't cache.
- **Updates**: a new worker installs and **waits** (no automatic `skipWaiting`). The registrar shows a "A new version is available" toast with a Reload button, which posts `SKIP_WAITING`; on `controllerchange` the page reloads. It also calls `registration.update()` whenever the app comes back to the foreground.
- **Push**: the "PUSH NOTIFICATIONS" section at the bottom of `sw.js` (see below).

## Push notifications (Web Push)

Flow: **/settings toggle → `subscribePush` → `push_subscriptions` → hourly job → `deliverDigest()` → `sendPushToUser()` → push service → service worker `push` → notification → `notificationclick` opens /inventory?view=expiring.**

- **`push_subscriptions`** (`src/db/schema/notifications.ts`): one row per browser/device: `user_id` (→ profiles, cascade), `endpoint` (unique), `p256dh`, `auth`, `user_agent` (from the request header), `created_at`, `last_used_at` (last successful send; null = never). RLS on.
- **Actions** (`src/lib/push-actions.ts`, all `requireUser()` + zod): `subscribePush(subscription)` upserts by endpoint (an endpoint saved for another user **moves** to this user) and sets `notify_push = true`. `unsubscribePush(endpoint | null)` deletes this user's row for that endpoint and sets `notify_push = false`. `updateNotifyHour(hour)` (0–23). `sendTestPush()` sends a test to all of the user's devices.
- **/settings** (`src/app/(app)/settings/`, linked from the header Sheet as "Settings and alerts", in `PROTECTED_PREFIXES`): "Daily expiry alerts" toggle (on = `notify_push` and this browser's subscription is saved for this user). **Notification permission is requested only when the user turns the toggle on, never on load** (iPhone also requires the tap). Turning on: permission → `serviceWorker.ready` → `pushManager.subscribe({ userVisibleOnly, applicationServerKey })` (re-subscribes if the existing one used another VAPID key) → `subscribePush`. Off: `subscription.unsubscribe()` + `unsubscribePush`. Also: alert time (7 AM–10 PM, `notify_hour`), the saved timezone, "Send test notification" (when on), "Email digest" (disabled, coming soon). States: dev mode (note), iPhone not installed ("Add FoodSense to your Home Screen first…"), unsupported, VAPID key missing, permission denied (how to re-enable in phone settings).
- **Delivery** (`deliverDigest()` in `src/lib/digest-server.ts`): `shouldSendPush()` skips users with `notify_push = false` or no subscriptions; also skipped (with a warning) if VAPID keys aren't set. Otherwise `buildDigestPushPayload()` → `sendPushToUser()` sends to **all** the user's subscriptions in parallel (TTL 12 h). 404/410 → that subscription is deleted; other errors are logged and never thrown, so one device can't fail the batch. Successful ones get `last_used_at`; the digest gets `sent_push_at` if at least one device accepted it. The one-per-day guarantee is unchanged: `deliverDigest()` still only runs when the job's insert created the digest row.
- **Payload** (`PushPayload`, `src/lib/push.ts`): `{ title, body, url, tag }`, tag `expiry-digest` so a newer alert replaces the older one. `public/sw.js` `push` shows it with `/icons/icon-192.png` and the badge `/icons/badge-96.png` (white silhouette on transparent, from `assets/badge.svg`); every push must show a notification. `notificationclick` closes it, then focuses an open FoodSense window and navigates it to `data.url` (same-origin paths only), or opens a new window.
- **Testing needs a production build over HTTPS**: the service worker only runs in production builds, and phones only allow push on HTTPS (iPhone: only for the Home Screen app, iOS 16.4+). Set the VAPID keys, `npm run build`, `npm start` (with `$env:INNGEST_DEV="1"` to run the job against `npm run inngest:dev`), and open it through an HTTPS tunnel. Tests: `src/lib/push.test.ts`.

## Receipt scanning

Flow: **photo → resized in the browser → signed upload to the private `receipts` bucket → `receipts` row → Inngest `receipt/uploaded` → AI reads it → saved corrections applied → `receipt_lines` → `/add/receipt/[id]` review screen → `confirmReceipt` → inventory items + corrections learned → photo deleted.**

- **Tables** (`src/db/schema/receipts.ts`, RLS on, no policies): `receipts` (household cascade, `uploaded_by` set null, unique `storage_path`, `status` = `uploading` → `uploaded` → `processing` → `parsed` | `failed`, later `confirmed`; `store_name`, `purchase_date`, friendly `error`, `model`, `parse_ms`) and `receipt_lines` (receipt cascade, `position`, `raw_text`, `name`, `category_slug` set null, `quantity`, `unit` (ITEM_UNITS check), `price_cents` (line total, negative for discounts), `is_food`, `confidence` 0–1).
- **Upload** (`/add/receipt`, `receipt-upload.tsx`): "Take a photo" or "Choose from photos". Take a photo on touch devices (`(pointer: coarse)`) opens the phone's camera app via `<input capture="environment">`; computers ignore `capture`, so they get the in-page camera `receipt-camera.tsx` (getUserMedia, preview not mirrored, still from a canvas, Use this photo / Retake, "Choose a photo instead" when the camera fails; follows the camera-stop RULE from "Camera scanning"). Then → `resizeImageToJpeg()` (longest side 1600 px, JPEG 0.85, EXIF rotation applied via `createImageBitmap({ imageOrientation: "from-image" })`) → `startReceiptUpload({ householdId })` (active-household check; inserts the row as `uploading`; `createSignedUploadUrl()` with the **user's** client) → XHR `PUT` to the signed URL (progress bar) → `finishReceiptUpload({ receiptId })` (uploader only: `uploading` → `uploaded`, sends the event; if sending fails the receipt is marked failed so "Try again" works) → `/add/receipt/[id]`.
- **RULE: the `receipts` bucket is private. Never make it public, never call `getPublicUrl` or create long-lived URLs for it.** `drizzle/0013_receipts_storage.sql` creates it (private, `image/jpeg` only, 5 MB) and the ONLY Storage policy: INSERT for `authenticated` when `public.can_upload_receipt(name)`, i.e. the path is the `storage_path` of this user's own `uploading` receipt in a household they belong to. No SELECT/UPDATE/DELETE policies: users can't read photos back; the job downloads them with the admin client. Files are at `{household_id}/{receipt_id}.jpg` (`receiptStoragePath()`).
- **The job** (`src/inngest/functions/parse-receipt.ts`, id `parse-receipt`): `retries: 4`, `concurrency: 2`, `throttle: 8/min` (free-tier rate limits). Steps: `mark-processing` (`startProcessing()`: only `uploaded`/`processing` rows; uses the row's `storage_path`, checked to be inside its `household_id` folder) → `read-receipt` (admin download + `parseReceiptImage()`; a 429 throws `RetryAfterError` with the provider's delay or 30 s; `unavailable` (503 after the provider's own retry + fallbacks) retries after 10 s and `bad_response` after 3 s (not Inngest's default backoff, which grows to minutes while the user watches "Reading…"), so an outage fails with `ai_busy` ("The receipt reader (Google Gemini) is overloaded…") after about a minute; bad key / rejected request / missing photo throw `NonRetriableError`) → `save-lines` (`saveParsedReceipt()`: one transaction, replaces earlier lines, status `parsed`). No lines → failed (`no_items`). `onFailure` stores a friendly message via `receiptFailureMessage(code)`: thrown errors carry only a failure **code** as their message, never raw error text, keys or stack traces. Parse time is logged inside the `read-receipt` step (warning above the 15 s target): code outside steps re-runs each time Inngest resumes the function, so logs there repeat.
- **Status page** (`/add/receipt/[id]`): `getReceiptView(userId, id)` joins `household_members`, so only receipts from the user's own households are shown (else 404). The page also loads the categories and shelf-life table. `receipt-status.tsx` polls `getReceiptStatus()` every second until settled; shows "Reading your receipt…" (after 20 s: "taking longer than usual…" + Add manually instead; after `STUCK_READING_MS` (3 min): also Try again), the failure with "Try again" (`retryReceipt`: `failed`, or `uploaded`/`processing` not updated for `STUCK_READING_MS` (e.g. the event was sent while Inngest was down) → `uploaded`, re-sends the event, same photo; if the old run finishes too, only the first save counts) and "Add manually instead", the review screen (`parsed`), or "Added N items" (`confirmed`).
- **AI** (`src/lib/receipt-ai/`): `parseReceiptImage(image, categories)` (`index.ts`) is the ONLY entry point. It builds the shared prompt (`prompt.ts`: our category slugs/names and units, the reading rules, e.g. no count in the name) and JSON Schema (`receiptJsonSchema()`), calls the provider, and runs `normalizeReceipt()` (`normalize.ts`, zod: weight-only lines like `(N) 0.65 lb x 0.55/lb` or `(G) … - (T) …` merged into their product with the NET weight as its quantity (`mergeWeightLines`; the line after is chosen when the price fits it better); a package size in the name (`FLOUR 5LB`) stays 1 item; a leading count equal to the quantity is dropped from the name (`withoutCount`: "4 Hass avocados" ×4 → "Hass avocados"), unknown slugs → null, non-food lines get no category, confidence clamped, quantity defaults to 1 and unit to `item`, prices rounded, empty lines dropped, max 150 lines). The Gemini provider (`gemini.ts`, `@google/genai`) sends the JPEG inline (base64) with `responseMimeType: "application/json"` + `responseJsonSchema`, temperature 0, no thinking config (not every model supports one), 60 s timeout, reads with `readWithHedge()` (`receipt-ai/hedge.ts`, pure, tested): the main model (25 s timeout per call; once more after 1.5 s if it was unavailable), with the backup models raced alongside once main hasn't answered in 12 s or has failed; the first answer wins and the other requests are aborted (a backup returning 404 is skipped); it returns which model answered (stored in `receipts.model`). It maps `ApiError` statuses to `ReceiptAiError` kinds (429 `rate_limited`, 401/403 `not_configured`, 5xx/network `unavailable`, other 4xx `rejected`; bad JSON `bad_response`).
- **Adding another provider** (e.g. Claude): add `src/lib/receipt-ai/claude.ts` exporting `createClaudeParser(): ReceiptParser` (send the image + the given prompt + JSON schema, return the raw JSON, map errors to `ReceiptAiError` kinds), register it in `PROVIDERS` in `index.ts`, add its key to `.env.example`, and set `RECEIPT_AI_PROVIDER=claude`. Prompt, schema and normalizer are shared; don't fork them per provider.
- Tests: `receipt-ai/normalize.test.ts` (validator/normalizer, prompt/schema, hints), `image-resize.test.ts` (size maths), `receipts.test.ts`, `receipt-keys.test.ts`, `receipt-corrections.test.ts`, `receipt-review.test.ts`.
- Not yet: deleting the ROWS of abandoned receipts (their photos are deleted after 7 days).

### Review and confirm

- **Review screen** (`receipt-review.tsx`, client): header with the store name and purchase date, both editable (date defaults to the receipt's, else the device's today; can't be in the future). Food lines are a checklist, checked by default **unless they'd already be expired** with the purchase date (`includedByDefault` / `predictLineExpiry` / `isAlreadyExpired` in `receipt-review.ts`, same rules as the server; expiring today still counts as fine). On an old receipt, short-lived food like fruit (5 fridge days) is probably gone, so those lines start unchecked with "Already expired · tick to add anyway", and an amber note says "This receipt is from Nov 5, so 4 items would already be expired…" with **"Use today's date"** (sets the purchase date to the device's today and re-checks those lines). A line's checkbox is automatic (`included: null`, follows the date) until the user ticks it or edits the line, which fixes it as it is, so a row never collapses mid-edit. Each checked row edits in place: name, category, quantity + unit, location (compact 3-way control; defaults to the category's `default_location` and follows category changes until the user picks one; same `LocationWarning` as the item form), price, and a live expiry preview from `resolveShelfLifeDays()` + `predictExpiryDate()`. A "Remembered" badge marks lines filled by a saved correction; lines with confidence < 0.6 are amber with "Check this". Unchecked rows collapse to one line. Non-food lines (the AI's call, after corrections) sit in a collapsed "Not added (N)" section; ticking one opens its editor (it needs a category). Sticky bar above the tab bar: "Add N items" (live count; disabled while saving or at 0). Errors show per row on submit, scrolling to the first.
- **`confirmReceipt`** (`src/lib/receipt-review-actions.ts`): `requireUser()`; `parseConfirmPayload()` (zod, `src/lib/receipt-review.ts`: only the CHECKED lines are sent; distinct line ids, name 1–100, category, quantity > 0, unit in `ITEM_UNITS`, location, price ≥ 0 or null, purchase date ≤ UTC today + 1); `getReceiptForUser()` (membership of the receipt's OWN household; items go there, not to the active household); status must be `parsed`; every line id must belong to this receipt; categories must exist. Expiry is recomputed on the server per line (`resolveShelfLifeDays` from one `getShelfLifeTable()` load + `predictExpiryDate`, source `predicted`). One transaction: first `UPDATE receipts SET status = 'confirmed' … WHERE status = 'parsed'` (claims it; a second confirm matches nothing, so nothing is ever added twice), then the `inventory_items` (created_by/updated_by = me) and `added` `item_events`, the lines' `final_*` (one `UPDATE … FROM (VALUES …)`; left-out lines get `final_included = false`), and the correction upserts/deletes. After commit: send `receipt/confirmed`, `revalidatePath("/inventory")`; the client toasts "Added 12 items from ALDI" (`confirmMessage`) and goes to `/inventory`.
- **`receipt_lines` columns**: `name`/`category_slug`/`quantity`/`unit`/`is_food` are what the review starts from (AI + correction). `ai_name`, `ai_category_slug`, `ai_quantity`, `ai_is_food` are the AI's own answer, written once by the job and never changed. `applied_correction` = a correction filled it. `final_included` (null until confirmed) and `final_name`/`final_category_slug`/`final_quantity`/`final_unit`/`final_location`/`final_price_cents` = what the user added. Lines read before these columns existed have null `ai_*`; confirm then treats the shown values as the AI's.

### Corrections (learning per household)

- **`receipt_corrections`**: `household_id` (cascade), `store_key`, `raw_key`, `name`, `category_slug` (set null), `unit` (nullable), `location` (nullable: where the household keeps it when that's not the category's usual place, e.g. bananas → pantry), `times_used`, timestamps; `UNIQUE (household_id, store_key, raw_key)`; RLS on, no policies. **Per household only**: never read another household's corrections.
- **Keys** (`src/lib/receipt-keys.ts`): `normalizeStoreKey()` uppercases, drops apostrophes, store numbers, digits, punctuation and generic words (`Walmart Supercenter #1234` → `WALMART`; `""` when there's no store). `normalizeRawKey()` uppercases and strips prices with their trailing tax flags (`3.48 F`), multi-buy (`2 @ 1.99`), weight notation, leading/trailing 4+ digit item codes and punctuation (keeping `%` and `&`); for merged lines (`… | …`) it uses the first part that names something, so weights never matter. `"GV 2% MLK GAL  3.48"` and `"GV 2% MLK GAL 3.48 F"` → `GV 2% MLK GAL`. Changing these functions changes every key: old corrections stop matching.
- **Saving** (at confirm, `planCorrections()`): for every CHECKED line whose final name (case/spacing ignored, `sameName`) or category differs from the AI's own answer, or that's kept somewhere other than its category's `default_location`, upsert (household, store key of the confirmed store name, raw key) with the final name/category and the location (null when it's the usual place, which clears a saved one); the unit only when the user changed it to a count unit (item/pack/bunch), and an upsert without a unit keeps the saved one. If a correction filled a line and the user put back the AI's answer and the usual place, that correction is deleted (this store's and the store-less one). Left-out lines teach nothing.
- **Applying** (job, `saveParsedReceipt()` → `applyCorrections()`): each line's (store key, raw key) is looked up for the receipt's household, falling back to `store_key = ''`. A match sets name and category (a category makes the line food), `receipt_lines.suggested_location` (the review screen starts there, counted as the user's choice so category changes don't move it) and the unit only between count units (a weight from this receipt wins); `applied_correction = true`; each used correction's `times_used` +1, in the same transaction as the lines (the save runs once per receipt, so retries don't double-count). The job also puts up to 20 of the household's corrections (most used, then most recent) in the prompt as hints (`getCorrectionHints()`; the store isn't known before reading, so each hint names its store and the model is told to use only matching ones). Hint text is user-entered: `hintText()` strips quotes, backslashes and newlines and caps the length.

### Accuracy (target 85%)

`measureAccuracy()` (`src/lib/receipt-review.ts`) at confirm; `receipts.accuracy` stores the **AI** number:

- **ai** (stored): of the lines the AI itself called food (`ai_is_food`), the share the user added with the AI's OWN name and category (name compared with `sameName`). Unticked = miss, except lines left out because they'd already be expired (the review sends them as `expiredLineIds`; they're not counted in any of the three numbers, since that's the receipt's age, not a misreading). **Lines filled by a correction are compared with the AI's original `ai_*` answer, not the corrected one**, so saved corrections can never make the AI look better: if the AI keeps misreading "GV MLK", it keeps counting as a miss even though the user no longer has to fix it. Lines the AI called non-food aren't in the denominator. Null if the AI found no food.
- **remembered** (logged): of the lines a correction filled, the share kept as filled (is the memory right?).
- **onScreen** (logged): of the food lines shown, the share kept as shown (AI + memory: what the user actually had to fix).
- All three are logged on confirm (`[FoodSense] receipt … confirmed: … AI accuracy 83% (10/12), remembered …, on screen …`). Quantity, unit, location and price edits don't count: the target is about recognising the items.

### Photo deletion (privacy: receipts can show card digits and addresses)

- **After confirm**: `confirmReceipt` sends `receipt/confirmed { receiptId }`; `delete-receipt-image` (`src/inngest/functions/receipt-images.ts`) deletes that photo with the admin client, only if the row is `confirmed`, and sets `receipts.image_deleted_at`. The receipt row and lines stay. (Request code can't delete it: users have no Storage DELETE policy, and the admin client is jobs-only.)
- **Daily cleanup** `cleanup-receipt-images` (cron `30 3 * * *`, UTC): photos of receipts never confirmed (any status but `confirmed`, so abandoned uploads and receipts stuck reading too) created more than `UNCONFIRMED_IMAGE_DAYS` (7) days ago, plus any `confirmed` receipt whose photo is still there (if the event couldn't be sent). Batches of 100 paths per Storage call/step, up to 20 per run; each sets `image_deleted_at`. Paths come from the rows and must be inside the row's household folder. A failed receipt whose photo is gone gets "We couldn't find the photo…" on Try again.

## "Use it up" recipes

Flow: **/recipes (active household) → active, non-expired items, soonest first → ingredient names → Spoonacular "find by ingredients" (cached) → our own matching + scoring → ranked cards → /recipes/[id] (details fetched on open, cached).** No AI-generated recipes and no "I cooked this" yet.

- **Ingredient names** (`ingredient-name.ts`): `toIngredientName()` turns an item name into a search term: lowercase, store brands (`BRANDS`), sizes, percentages, numbers, possessives, punctuation and noise words (`NOISE`: organic, fresh, large, bag, measures…) dropped, simple plurals singular (`singular()`, with `KEEP_AS_IS` exceptions like hummus). "Great Value 2% milk" → `milk`, "Organic bananas" → `banana`. Letters and spaces only, max 40 characters. `displayIngredientName()` is the same but keeps plurals (card text). `ingredientMatches(recipeIngredient, itemName)`: token sets (noise dropped, singular); one must contain the other, and the extra words mustn't be in `DIFFERENT_PRODUCT` (coconut, almond, sauce, juice, broth, butter, cream, powder, sweet, …), so "baby spinach" ↔ "Spinach" and "whole milk" ↔ "2% milk" match, but "coconut milk", "tomato sauce", "peanut butter", "cream cheese", "sweet potato" don't match milk, tomatoes, butter, cheese, potatoes.
- **Scoring** (`score.ts`, pure, tested):
  - Only `active` items with `daysLeft >= 0` count (`usableItems`); expired or used items never do (a recipe needing them counts them as missing).
  - Urgency weight by days left (`urgencyWeight`): today 1.0, tomorrow 0.9, then 0.75, 0.6, 0.45, 0.3, 0.2 (6 days), 0.1 from 7 days on; expired 0. Steep over the first 3 days so food about to go off dominates.
  - Each recipe ingredient takes the most urgent matching item not used yet (each item counts once). **score = Σ weights − `MISSING_PENALTY` (0.1) × missing ingredients.**
  - **Acceptance rule:** with 2+ items expiring within `URGENT_DAYS` (3), every recipe that uses 2+ of them (`tier: 1`) ranks above every recipe that doesn't, whatever the scores. Then score, fewer missing, more items used, title. `meetsAcceptanceRule()` checks the top recipe. Tested in `score.test.ts` ("ACCEPTANCE: …").
  - Each scored recipe carries `matched` (item, recipe ingredient, days left, weight; most urgent first), `missing`, `urgentUsed`, so the card can say why it ranks high (`recipe-text.ts`: "Uses 3 items expiring soon: Milk (today), Spinach (tomorrow)", "Uses 5 of your items · missing 2").
- **Searching** (`getSuggestions()` in `recipes-server.ts`): ingredients = the 10 soonest-expiring usable items (`searchIngredients`, simplified, deduplicated); `findByIngredients` with `ranking=2` (fewest missing), `ignorePantry=true`, 20 results. Spoonacular's ranking is only the candidate list: we re-rank with our matching against ALL usable items. If the rule applies and no candidate uses 2+ urgent items, a second search with only the urgent items (max 6, `ranking=1`: most used, 10 results) is merged in, so the top recipe can meet it.
- **Spoonacular client** (`spoonacular.ts`, server only): key in the `x-api-key` header (never the URL), 8 s timeout, `cache: "no-store"`; responses validated by `spoonacular-parse.ts` (images only https from `RECIPE_IMAGE_HOSTS`, also the only hosts in `next.config.ts`; links only http(s); HTML instructions turned into plain-text steps, never rendered as HTML). Errors → `SpoonacularError` kinds: 402 `quota` ("Recipe suggestions are taking a break until tomorrow."), 401/403 or no key `not_configured`, 429 `rate_limited`, 404 `not_found`, else `unavailable`; the pages show `recipeProblemMessage()`, never raw errors.
- **Privacy: only plain ingredient names are sent to Spoonacular**, never user, household or item ids, quantities or dates.
- **Caching** (to stay inside the free daily quota; shared by all households, since they hold only recipe data and ingredient names; RLS on, no policies): `recipe_cache` (key = `searchCacheKey()`, a sha256 of the sorted, deduplicated, lowercased ingredient list + ranking + number; `results` jsonb of `RecipeSummary`) reused for **12 hours**; `recipe_details_cache` (by recipe id, jsonb `RecipeDetails`) reused for **7 days**. Details are fetched only when someone opens a recipe; the list shows ready times only if they're already cached. If Spoonacular fails, an older cached answer is used (the list says "Showing earlier suggestions…").
- **Refresh** (`refreshRecipes`, `recipe-actions.ts`): active-household check, then claims `recipe_refreshes` (one row per household; `INSERT … ON CONFLICT DO UPDATE … WHERE refreshed_at < now() - 10 minutes`): at most once per 10 minutes per household ("Try again in N minutes"). It re-runs the searches skipping the cache (results stored again), then `revalidatePath("/recipes")`.
- **"Today"** on these server-rendered pages is the user's saved timezone (`userToday()`, from `profiles.timezone`, which `TimezoneSync` keeps in step with the device), not UTC.
- **Pages**: `/recipes`: "Use these first" chips (items expiring within 3 days, with badges), then "Use it up" (or "Ideas for what you have" when nothing expires soon) with Refresh and ranked cards (image, title, urgent line, usage line, ready time if known). Empty: no usable items → "Add some food first" + link to /add. `/recipes/[id]`: photo, ready time, servings, "You have (N)" (each with your item and its expiry badge) and "You'll need (N)", numbered instructions, "View original recipe" (source, new tab, `noopener noreferrer`), the recipe's credit line.
- **RULE: Spoonacular attribution is required by their terms.** Every page showing Spoonacular data shows `SpoonacularAttribution` ("Recipe data powered by Spoonacular", linking to the recipe's Spoonacular page or spoonacular.com/food-api), and the recipe page links to the original source and shows `creditsText`. Don't remove them.
- Tests: `recipes/ingredient-name.test.ts`, `score.test.ts` (incl. the acceptance rule), `spoonacular-parse.test.ts`, `recipe-text.test.ts`.

## Pages keep their state when you leave (Activity)

With Cache Components, Next.js doesn't unmount a page on navigation: it hides it with React `<Activity>` and restores its state when you return (up to 3 routes; see `node_modules/next/dist/docs/01-app/02-guides/preserving-ui-state.md`). Effects are cleaned up while hidden and re-run when shown, so the camera rules still hold. **A flow that should start fresh on each visit must reset its own state.** For a whole "add something" flow, wrap it in `<FreshOnReturn>` (`src/components/fresh-on-return.tsx`): when the page is hidden, a `useLayoutEffect` cleanup (runs before hiding, so no flash of stale state) bumps a key, so everything inside remounts with its initial state, including `useActionState` results. Used by `/add/manual` (ItemForm), `/add/barcode` (BarcodeAdd) and `/add/receipt` (ReceiptUpload). Unsaved input there is cleared when you leave the page. The receipt review switches its parent to "Added N items" on success (`onConfirmed`) so going back never shows a stale, already-confirmed review.

## Next.js version note

This project uses Next.js 16, which has breaking changes compared with older versions. See `AGENTS.md` and check the docs in `node_modules/next/dist/docs/` before writing Next.js code.
