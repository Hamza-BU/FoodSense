# FoodSense

A mobile-first web app (installable as a PWA) that helps households waste less food.

## The problem

Food gets forgotten at the back of the fridge, freezer and pantry until it has gone off. Keeping track of what you have and when it expires is tedious, so most people don't do it.

## The solution

FoodSense tracks what's in your fridge, freezer and pantry, predicts when each item will expire, sends a daily expiry alert, and suggests "use it up" recipes. Adding food is meant to be effortless: scan a barcode, snap a receipt, or take a photo of your fridge. Everyone in the household shares one inventory in real time.

## Planned features

- **Accounts & households**: sign up, create or join a household, and share one inventory.
- **Inventory**: track items across fridge, freezer and pantry with quantities and dates.
- **Barcode scanning**: scan products with your phone camera to add them instantly.
- **Shelf-life prediction**: estimate expiry dates from food type and storage location.
- **Expiry notifications**: a daily alert (push and email) for items about to expire.
- **Receipt scanning**: photograph a grocery receipt to add everything at once.
- **Real-time sharing**: changes from anyone in the household appear for everyone instantly.
- **Recipes**: "use it up" recipe suggestions based on what's expiring soon.
- **Waste dashboard**: charts showing what you've used versus wasted over time.

## Tech stack

| Area | Technology |
| --- | --- |
| Framework | Next.js (App Router) + TypeScript |
| UI | Tailwind CSS + shadcn/ui |
| Backend | Supabase (Auth, Postgres, Realtime, Storage) |
| ORM | Drizzle ORM |
| Barcode scanning | html5-qrcode |
| Product data | Open Food Facts API |
| Shelf-life rules | USDA FoodKeeper data |
| AI (receipts, recipes) | Claude API |
| Background jobs | Inngest |
| Notifications | Web Push |
| Email | Resend |
| Charts | Recharts |
| Hosting | Vercel |

## Getting started

Requires Node.js 20.9 or later.

```bash
git clone https://github.com/Hamza-BU/FoodSense.git
cd FoodSense
npm install
npm run dev
```

Then open http://localhost:3000.
