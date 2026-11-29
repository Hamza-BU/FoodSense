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

## Next.js version note

This project uses Next.js 16, which has breaking changes compared with older versions. See `AGENTS.md` and check the docs in `node_modules/next/dist/docs/` before writing Next.js code.
