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
```

## Project structure

- `src/app/page.tsx`: public landing page.
- `src/app/(app)/`: route group for the logged-in app. The parentheses keep it out of the URL (`/inventory`, not `/app/inventory`). Its `layout.tsx` provides the top header and the fixed bottom tab bar, inside a narrow centered column (`max-w-md`). Tab routes: `inventory`, `add`, `recipes`, `insights`.
- `src/components/ui/`: shadcn/ui components (generated; add more with `npx shadcn@latest add <name>`, and avoid hand-editing them).
- `src/components/`: our own components (e.g. `bottom-nav.tsx`).
- `src/lib/utils.ts`: the `cn()` class-name helper.
- `src/lib/supabase/`: Supabase clients (built on `@supabase/ssr`).
- `src/proxy.ts`: Next 16 request interceptor (formerly `middleware.ts`); refreshes the Supabase session on every non-static request.
- `src/db/index.ts`: Drizzle client (`db`). **Server-only** (guarded by `import "server-only"`).
- `src/db/schema/`: Drizzle table definitions, one file per area, re-exported from `src/db/schema/index.ts`.
- `drizzle/`: generated SQL migrations + snapshots. Commit them; don't hand-edit them.
- `src/lib/invite-code.ts`: `generateInviteCode()` for household invite codes.
- `src/app/api/health/route.ts`: **temporary** Supabase connectivity check (`GET /api/health`); remove once real features exist.

## Supabase

Which client to use:

- **Server Components, Route Handlers, Server Actions** → `import { createClient } from "@/lib/supabase/server"` (async: `const supabase = await createClient()`). Create one per request; never cache it in a module variable.
- **Client Components** (`"use client"`) → `import { createClient } from "@/lib/supabase/client"` (sync, singleton).
- **Proxy only** → `updateSession()` in `src/lib/supabase/proxy.ts`. Don't use it elsewhere.

Rules:

- To check who's logged in on the server, use `supabase.auth.getClaims()`, never `getSession()`.
- `src/lib/supabase/env.ts` reads the env vars and throws a clear error if one is missing.

Env vars (in `.env.local`; names listed in `.env.example`), found in the Supabase dashboard under Project Settings → API Keys:

- `NEXT_PUBLIC_SUPABASE_URL`: project URL, `https://<project-ref>.supabase.co`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: publishable key (`sb_publishable_...`)

## Database (Drizzle)

- **The db client is server-only.** Import `db` from `@/db` only in Server Components, Route Handlers, Server Actions and background jobs, never in Client Components. It connects as the database owner, so it **bypasses RLS**: always scope queries to the current user/household yourself.
- Schema lives in `src/db/schema/`. Add new tables in a file there and re-export it from `index.ts`.
- Supabase's `auth.users` is referenced via `authUsers` from `drizzle-orm/supabase`. Never re-export it from the schema index, so drizzle-kit never touches the auth schema. `drizzle.config.ts` also limits drizzle-kit to the `public` schema.
- RLS is enabled on every table (`.enableRLS()`) but has no policies yet. Policies get added when we build Realtime.
- Timestamps: `timestamp(..., { withTimezone: true }).notNull().defaultNow()`.

Migration workflow (never use `drizzle-kit push`):

1. Edit the schema in `src/db/schema/`.
2. `npm run db:generate -- --name <short_description>`: writes a SQL file to `drizzle/`. Review it.
3. `npm run db:migrate`: applies pending migrations to Supabase.
4. Commit the schema change and the migration files together.

`npm run db:studio` opens Drizzle Studio to browse data.

Env vars (Supabase dashboard → Connect):

- `DATABASE_URL`: Transaction pooler, port 6543. Used by the app (`prepare: false` is required).
- `DIRECT_URL`: Session pooler, port 5432. Used by drizzle-kit for migrations.
- Theme colors are shadcn CSS variables in `src/app/globals.css`. The primary color is the brand green.

## Next.js version note

This project uses Next.js 16, which has breaking changes compared with older versions. See `AGENTS.md` and check the docs in `node_modules/next/dist/docs/` before writing Next.js code.
