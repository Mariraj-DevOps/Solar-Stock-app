# BuildPilot — construction projects, materials and buying

BuildPilot plans construction work, tracks stock on every site, and tells you what to buy and when,
so materials are never bought too early or too late. Each company that uses it sees its own name,
logo and colour.

Built with React, TypeScript, Express, PostgreSQL (Drizzle ORM), Firebase sign-in and Google Gemini.

## How the app is organised

Five places in the menu, the same on computer and phone:

| Menu | What it is for |
| --- | --- |
| **Home** | What needs attention today: shortages, late deliveries, approvals. One tap to act. |
| **Projects** | Every site. Each project has five tabs: Overview, Work plan, Materials, Money, Files. |
| **Materials** | Stock in every store and site, stock in / out, and the full history. |
| **Buying** | Three steps: 1. What to buy → 2. Requests (manager approves) → 3. Orders (receive deliveries). Plus suppliers. |
| **Site update** | Daily report from site. Works without internet and sends later. |

Also: **Alerts** (bell), **AI** (top right on every screen), and **Reports** / **Settings** in the account menu.


### Where the old screens went

| Before | Now |
| --- | --- |
| Dashboard | Home |
| Inventory & Ledger | Materials (Stock now / History / Material list) |
| MRP Forecast | Buying → 1. What to buy |
| Procurement & POs | Buying → 2. Requests and 3. Orders |
| Suppliers | Buying → Suppliers |
| Site Operations | Site update |
| Alerts & Reports | Alerts (bell) and Reports |
| AI Supervisor page | Ask AI button on every screen |
| Team & Access | Settings |
| 14 project tabs | 5 tabs with sections inside |

Old web addresses (`/mrp`, `/inventory`, `/procurement`, …) still open the right new screen.

## Look and feel

- **No sidebar.** A floating pill menu at the top on a computer; a floating black pill bar at the bottom on a phone.
- **Neutral canvas, white cards, near-black ink, one accent colour.** Tokens live in `src/index.css`
  (`bg-canvas`, `card`, `bg-brand-900`, `text-ink-500`, `bg-tint-50`). Screens never use fixed colour codes.
- **Icons** come from Phosphor, re-exported in `src/components/icons.ts` so the set can be swapped in one file.
- **Shared pieces** in `src/components`: `UiPrimitives.tsx` (status pills, progress ring, dialogs, messages),
  `BuyPlanList.tsx` (the "to buy" list with stock bars), `Layout.tsx` (menu, search, account menu).
- Press **Ctrl/⌘ K** anywhere to search projects and screens, or to send what you typed to the assistant.

## The assistant

Open it with the **AI** button on any screen (`src/components/AiAssistant.tsx`). It answers about the open
project, or about all projects when none is open.

- **One-tap answers** (What to buy, Late deliveries, On time?, Low stock, On site today) read the database
  directly. They are instant, exact, and work even without an AI key.
- **Answers are cards, not paragraphs.** Each tool result is turned into a typed "block" on the server
  (`blocksFromTool` in `src/server/gemini.ts`) and drawn as a card with buttons: request a material, open an
  order, jump to a project. Numbers on cards always come from the database, never from the language model.
- **Read a document.** Attach a PDF, image or CSV, pick its type, and the assistant saves it to the project
  and shows what it found (items, materials, dates, warnings). An engineer still has to approve it.
- **Typed or spoken questions** go to Gemini, which may call the same tools. Voice uses the browser's speech
  recognition where available. These need `GEMINI_API_KEY`.

## Selling to other companies (branding)

- **Company name, logo and colour** are set in **Settings → Company** by an admin. No code change needed.
  The accent colour across the app follows it (`src/lib/brand.ts`); surfaces and text stay neutral.
- **Product name** shown on the sign-in screen is `PRODUCT_NAME` in `src/lib/brand.ts`.

**Important — one company per installation today.** Everyone who signs in joins the single company in the
database, and the first real person to sign in becomes its Super Admin (`src/middleware/auth.ts`). Every
table already carries a `company_id`, so data is ready for many companies, but there is no "create a new
company" or invite flow yet. Until that is built, give each customer their own installation and database.

## Rules the app enforces

- Buying follows the schedule: order dates come from task dates, stock, orders on the way, supplier
  delivery time and the minimum stock level. Nothing is recommended if stock or incoming orders cover it.
- A shortage that already has a purchase request waiting for approval cannot be requested again
  (blocked on the server for people and for the AI assistant).
- The AI assistant can prepare a purchase request; only a manager's approval creates an order.
- AI readings of uploaded files stay as drafts until an engineer checks them.
- Every stock change is saved as a history record; stock cannot go below zero.
- Permissions are checked on the server for every request, not only hidden in the menu.

## Running it

```bash
bun install        # or: npm install --legacy-peer-deps
cp .env.example .env   # fill in the values
npm run dev        # http://localhost:3000
npm run lint       # type-check
npm run build      # production build
```

### Database

Tables are defined in `src/db/schema.ts`. After pulling this version, apply the schema once:

```bash
npx drizzle-kit push --config src/db/drizzle.config.ts
```

This version adds two columns to `companies`: `brand_color` and `logo_url`. The server also tries to add
them itself on first start, but that only works if the runtime database user is allowed to alter tables.

On first start with an empty database, demo data (clearly marked as demo) is created by `src/db/seed.ts`.

### Other services

`src/server/adapters.ts` has the connection points for file storage, phone notifications, email and maps.
Settings shows which ones are connected.
