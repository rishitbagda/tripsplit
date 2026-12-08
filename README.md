# TripSplit

Plan a multi-stop group trip, share it with friends, track who paid for what, and get a fair end-of-trip settlement. Built solo for PromptWars x CodersOfIITP (GDG IIT Patna x Hack2Skill), a one-day build.

**Live app:** https://tripsplit-rishitbagda.vercel.app (open `/demo` for a pre-filled, read-only Rajasthan trip, no sign-up needed)

![Trip ledger on desktop](docs/screenshots/desktop-stage-4-ledger.jpg)

## Features

**Trip and group**
- Create a trip with name, origin, destination, optional cities on the way, dates and base currency.
- Invite by shareable link or a 12-character join code. Anyone can join an ongoing trip; the join date is recorded.
- Members can be marked as left from a date, or leave themselves, and are not charged for later expenses.
- Two roles: Admin (members, roles, settings, closing the trip) and Member.
- Everyone sees the same data. Sync is refresh-based, not push: pages re-read the trip after every change and when the tab regains focus, and closed trips, Analysis and Members also refresh every 20 seconds while visible (never during a save or while typing).

**Route**
- Origin, destination and any number of stops. Add, edit, remove and reorder stops at any time, including in the middle of a planned route.
- A travel mode for each leg: car, bus, train, flight, bike or walk. Each stop carries arrival and departure times, length of stay and notes.
- A route map (OpenStreetMap) draws every stop in order; stop names are located with the free Nominatim geocoder, cached in the browser, and the route list stays fully usable if the map cannot load.

**Expenses and balances**
- Title, amount, category (stay, food, transport, activities, shopping, other), date, one payer and the people it is split among.
- Equal split or exact amounts per person. Exact amounts are typed by the user, and the form shows how much is still to assign.
- Known costs (hotel, cab, tickets) can be entered with a "Fixed expense" flag and the list of people who must pay.
- Rounding is exact: shares always add up to the expense total, to the paisa.
- Running balances for every member on the main screen.

**End-of-trip analysis (when an admin closes the trip)**
- Total trip cost, per-person paid, consumed and net.
- Category chart and day-wise spending chart.
- A settlement plan showing who pays whom and how much.

**Experience**
- Mobile-first, responsive design for phone and desktop, with loading, empty and error states.
- Read-only demo trip at `/demo`.


## Problem statement coverage

Every must-have requirement (PS sections 4.1-4.7) and every listed edge case, mapped to where it is implemented and tested.

| PS requirement | Implementation |
| --- | --- |
| 4.1 Trip and group management | Create trip (name, origin, destination, waypoints, dates, currency) in `src/app/page.tsx`; invite link and 12-character join code in `src/app/join/`; join and leave dates recorded per member with day-granularity expense eligibility and admin override; Admin and Member roles; same data for everyone with refresh-based sync (re-read after each change, on tab focus, and every 20 s on closed trips, Analysis and Members) in `src/components/trip/trip-shell.tsx`. |
| 4.2 Route planning with multiple stops | `src/components/route/route.tsx`: any number of intermediate stops; add, remove, edit and reorder at any time, including mid-route inserts; per-leg travel mode (car, bus, train, flight, bike, walk); per-stop arrival/departure, stay length and notes; shared with the whole group; route map in `src/components/route/route-map.tsx`. |
| 4.3 Expense tracking | `src/components/expenses/expenses.tsx`: title, amount, the six categories, date, one payer, split among selected people; equal split and exact per-person amounts with a remaining-to-assign indicator; late-joiner / early-leaver eligibility by date with an explicit admin include ("Included by override" flag); fixed expenses with a named payer list; exact paisa rounding so shares always sum to the total. |
| 4.4 Live balances | Running net balance for every member on the trip screen (`src/components/expenses/expenses.tsx` balances panel), updated after every change. |
| 4.5 End-of-trip analysis and settlement | Closing the trip stores an immutable analysis snapshot (`close_analysis`): total cost, per-person paid vs consumed vs net, category chart, day-wise chart, and a settlement plan. The plan searches for the fewest transfers (exact search up to 22 non-zero balances, checked against a brute-force oracle in `test/money.test.js`; greedy fallback beyond, recorded in the result); circular debts cancel out. |
| 4.6 Frontend and experience | Tailwind CSS 4 design system with Fraunces and Space Grotesk type, mobile-first responsive layouts, and explicit loading, empty and error states across `src/components/`. |
| 4.7 Deployment | Live at https://tripsplit-rishitbagda.vercel.app (this repo auto-deploys from `main`); a pre-filled read-only demo trip for evaluators is at `/demo`. |

| PS edge case | How it is handled |
| --- | --- |
| Person joins mid-trip | Only expenses dated on or after their join date include them, unless the admin explicitly includes them. |
| Person leaves early | Expenses dated after their leave date exclude them automatically. |
| Expense split among only some people | Shares are created only for the selected people; others are untouched. |
| Payer is part of the split | Their own share is never counted as owed to themselves. |
| Amounts that do not divide evenly | Integer-paisa arithmetic; the remainder goes to members in a fixed order so totals match exactly. |
| Circular debts (A to B to C to A) | Net balances are computed first, so cycles cancel before the settlement plan is built. |
| Two people editing at the same time | Optimistic version checks on expenses and route; a stale edit is rejected with a clear message instead of losing data; expense creation is idempotent. |
| New stop between two existing stops | Stops are re-ordered server-side and the route updates for everyone. |
| Travel mode changed between two stops | The leg's mode is saved with the route version and shown on the route and map. |

## How the logic works

**Late joiners and early leavers.** Each member has a join date and an optional leave date, in the trip's local calendar. By default a member is only included in expenses dated from their join date through their leave date, inclusive. The add-expense form pre-selects exactly those people. An admin can explicitly include someone in an earlier expense; that share is flagged "Included by override". A person who pays and is part of the split is not owed their own share.

**Money is deterministic code.** All amounts are integer paise. No floating point and no LLM touches money. Equal splits give the remainder paise to members in a fixed order, so totals always match. The same rules run in SQL (the source of truth) and in TypeScript, and tests compare the two.

**Settlement.** Closing the trip stores the net balance of every member and a settlement plan. Circular debts (A pays B, B pays C, C pays A) cancel out. For up to 22 members with a non-zero balance, the app searches for the plan with the fewest transfers (exact search, checked against a brute-force oracle in tests). Beyond that size, or if the search hits its time limit, it uses a greedy plan that still settles everyone correctly but can use a few more transfers. The result records which method was used. The screen calls the result "Settlement plan".

**Two people editing at once.** Expenses and the route carry a version number. A stale edit is rejected with a clear message instead of overwriting newer data. Creating an expense is idempotent, so a retried request cannot double-add.


## Repository structure

```
src/
  app/            Next.js routes, server actions and API handlers (App Router)
  assets/         Images imported by the app (stop photos)
  components/
    trip/         Trip shell, write path, entry/join, members, analysis
    expenses/     Expense ledger, expense editor, budget
    settlement/   UPI pay button and UPI QR upload
    route/        Route editor, route map, stop suggestions
    recap/        Shareable recap controls
    ui/           Small shared pieces
  lib/
    money/        Integer money, settlement solver, budgets, UPI links
    trip/         Trip types, form parsers, operation handlers, recap math
    route/        Geocoding, stop photos, suggestions
    server/       Supabase access and trip session (server-only)
supabase/         Database migrations (apply in filename order)
test/
  unit/           Unit tests (pnpm test)
  rpc/            Database RPC tests (pnpm test:rpc)
e2e/              Playwright browser tests (run against a deployment)
demo/             Read-only demo-trip snapshot served at /demo
scripts/          Build and verification helpers
docs/             Documentation assets: README screenshots
```

Everything money-related runs twice, in `src/lib/` (TypeScript) and in `supabase/` (SQL), and `test/` compares the two.

## Tech stack

Next.js 15 (App Router, React 19, server actions), TypeScript, Supabase Postgres (transactional RPCs), Tailwind CSS 4, Playwright and the Node test runner, deployed on Vercel. Members are identified by an HTTP-only, SameSite session cookie issued when they create or join a trip; there are no passwords.

## Engineering and code quality

- **Strict TypeScript**: `src/lib/trip/trip-types.ts` describes the trip payload. The server-only Supabase adapter casts RPC results to their expected TypeScript types.
- **Trip mutations**: `src/app/actions.ts` checks the request origin and returns typed outcomes for trip writes. The client (`src/components/trip/trip-write.tsx`) serializes those writes and refreshes on conflicts. Recap sharing uses a separate server action in `src/app/recap-share-actions.ts`.
- **Optimistic concurrency**: route and expense edits carry an expected version; a stale write is rejected in SQL (`PT409`) and the UI re-reads instead of losing either person's change.
- **Integer money only**: all amounts are paise (minor units) end to end, in TypeScript and in SQL, with the same logic implemented twice and compared by tests (`src/lib/money/money.ts` against `supabase/`).
- **Session security**: 256-bit session tokens stored hashed, httpOnly + SameSite cookies, same-origin checks on mutations, service-role keys never reach the browser, and the shareable recap is a frozen projection with no member IDs.
- **Small documented modules**: every file in `src/lib/` and `src/components/` opens with its contract; exported helpers carry JSDoc.
- **Three test layers**: unit tests discovered from `test/unit/*.test.ts` (`pnpm test`), database RPC tests against a real Postgres (`pnpm test:rpc`), and Playwright end-to-end tests against a deployment (`e2e/`).
- **App typecheck**: `pnpm typecheck` generates the Next.js declarations before checking the app, so it works from a fresh checkout.
- **Lint-clean**: `pnpm lint` (ESLint with the Next.js core-web-vitals and TypeScript rules) reports zero errors and zero warnings.

## Extra features beyond the brief

- Read-only demo trip with a pre-filled closed trip.
- Running balances panel and a ledger with category summary, split tags and a late-joiner divider.
- Join by link and by typed code, with validation and clear errors.
- Exact settlement search up to 22 balances.
- Record and void full or partial [settlement payments](#extra-feature-settlement-payments) after closing a trip.
- [UPI pay links and desktop QR codes](#extra-feature-upi-pay-links) for closed INR trips.
- [Scan your UPI QR](#extra-feature-scan-your-upi-qr) to fill in your UPI ID.
- [Trip budget](#extra-feature-trip-budget) with spending progress, daily pace and optional category limits.
- [Shareable recap](#extra-feature-shareable-recap) for closed trips.
- Download the shareable recap as a PDF from the recap page (browser print to PDF, no extra service). The recap includes a spend history of every expense with payer, category and split.
- Multi-city routes: add cities on the way when creating a trip; they become ordered journey stops and the header shows the full route (no database change).
- Route map on OpenStreetMap tiles, with per-browser geocode caching and a graceful fallback (no API key needed).
- Per-stop travel suggestions ("Around <stop>") from Gemini: cached server-side so each place is looked up at most once, capped at 40 live lookups a day, pre-generated for the demo stops, and hidden with a plain note when unavailable. Suggestions never touch money or trip data.
- Idempotent writes, optimistic version conflicts and server-side session checks.

## Open-source libraries declared

Next.js, React, Tailwind CSS, Supabase client libraries, `jsqr` (reads UPI QR images in the browser), `qrcode` (draws UPI payment QR codes), Fraunces and Space Grotesk fonts (via Fontsource), Playwright and TypeScript for tests. No boilerplate template was used; all application code was written during the event window (first commit 7 Dec 2026, 14:34 IST).

## Screenshots

| Desktop | Phone |
| --- | --- |
| ![Home](docs/screenshots/desktop-01-home.jpg) | ![Home](docs/screenshots/mobile-01-home.jpg) |
| ![Route](docs/screenshots/desktop-04-trip-route.jpg) | ![Route](docs/screenshots/mobile-04-trip-route.jpg) |
| ![Add expense](docs/screenshots/desktop-stage-4-expense-exact.jpg) | ![Add expense](docs/screenshots/mobile-stage-4-expense-exact.jpg) |
| ![Budget](docs/screenshots/desktop-10-budget.jpg) | ![Budget](docs/screenshots/mobile-10-budget.jpg) |
| ![Route map](docs/screenshots/desktop-12-route-map.jpg) | ![Route map](docs/screenshots/mobile-12-route-map.jpg) |
| ![Stop suggestions](docs/screenshots/desktop-13-suggestions.jpg) | ![Stop suggestions](docs/screenshots/mobile-13-suggestions.jpg) |
| ![Analysis](docs/screenshots/desktop-08-trip-analysis.jpg) | ![Analysis](docs/screenshots/mobile-08-trip-analysis.jpg) |
| ![Public recap](docs/screenshots/desktop-11-recap.png) | ![Public recap](docs/screenshots/mobile-11-recap.png) |

## Setup

Requires Node 22 and pnpm.

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local   # then fill in the values
pnpm dev                     # http://localhost:3000
```

1. Create a Supabase project and apply the SQL files in `supabase/migrations` in filename order.
2. Set the environment variables below. Never commit real keys; `.env.local` is ignored by git.
3. `pnpm test` runs unit tests. `pnpm test:rpc` runs the database tests and needs `DATABASE_URL` for a dedicated test database. `pnpm e2e` runs the browser tests against `E2E_BASE_URL`.

| Variable | Usage |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL, read server-side first. |
| `NEXT_PUBLIC_SUPABASE_URL` | Fallback project URL. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public Supabase key. The UI has no browser database client. |
| `SUPABASE_SECRET_KEY` | Server-only key. Keep it out of the browser and out of git. |
| `DATABASE_URL` | Only for `pnpm test:rpc`. |
| `DEMO_SNAPSHOT_PATH` | Optional path to the demo snapshot. Defaults to `demo/demo-snapshot.json`. |
| `GEMINI_API_KEY` | Optional. Enables live per-stop travel suggestions. Server-side only; without it the cards show a plain unavailable note. |

The sections below are the technical notes for the database layer, tests and browser verification.

## RPCs

Apply the SQL files in `supabase/migrations` in filename order. Keep the Supabase service role and returned session tokens server-side and out of logs. `create_trip` bootstraps the admin session, and `join_trip` uses a case-sensitive join code to issue a new member session. Other trip RPCs take `trip_id` and `session_token` and check the trip-scoped SHA-256 digest before serving the request.

**Design assumption — eligibility uses trip-local calendar dates.** A member is eligible from their local join date through their local leave date, inclusive. The database records timestamps for joins and leaves. The trip time zone defaults to UTC and can be set when creating the trip. Expense dates determine eligibility even for backfilled entries. `suggest_participants` returns IDs for preselection, and the caller supplies the final selection. The payer receives full credit regardless of eligibility. An admin can include an ineligible participant, and the split records that override. A membership change preserves existing splits.

- Expense mutations require an explicit title and participant selection. Notes are optional. Create retries use the same request UUID and payload. Edits and soft deletes use the current expense version. Equal splits assign remainder paise in ascending member ID order.
- Any active member can edit the route with the current `route_version`. Positions are zero-based. Adjacent pairs retain their transport mode when the pair survives an edit, and new pairs start with `car` mode.
- `get_trip_state` returns the route, roster, active expense splits, net balances, and the 50 most recent mutations in one read. Refetch after a mutation and when the client regains focus. Departed members retain access to trip reads.
- Admins can update the trip name and dates, mark members as departed, and manage roles. A trip retains at least one active admin. Members can leave voluntarily.
- `close_trip` lets an active admin close the trip and persist its full analysis in the same transaction. Subsequent calls from trip members return the stored analysis. Stale expense or route versions return a conflict.

## Local demo

Demo seeding requires an active admin session from an existing open trip. The database owner can enable the Rajasthan fixture on a local or test database.

```sql
ALTER DATABASE postgres SET tripsplit.demo_enabled = 'on';
```

Use the actual database name in place of `postgres`. Call `seed_demo_trip` through the service role with the source trip ID and admin token. It returns credentials for the seeded trip and its four members. Reset the database option when finished.

```sql
ALTER DATABASE postgres RESET tripsplit.demo_enabled;
```

## Tests

Use Node 20 and pnpm. The unit suite covers integer money operations, the shared acceptance ledgers, and randomized exact settlement comparisons against a brute-force oracle.

```sh
pnpm install --frozen-lockfile
pnpm test
```

For RPC tests, apply all migrations to a dedicated local Supabase database. Set `DATABASE_URL` to its direct connection using the local database owner and make `psql` available on your path. The tests execute the public RPCs under `service_role`, compare SQL and TypeScript money results, and use separate database connections and trip sessions for persisted refresh and stale-edit checks. They also assert the exact demo ledger and stored analysis.

```sh
pnpm test:rpc
```

## AI assistance

OpenAI Codex assisted with implementation, tests, SQL migrations, and documentation for Stages 1 and 2.

## Stage 3 web app

From this directory, use Node 20 and the version of pnpm in `package.json`. Apply the existing migrations to your Supabase project before connecting the app.

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local
# Fill in the Stage 3 variables in .env.local.
pnpm dev
```

Open `http://localhost:3000`. Run `pnpm build` followed by `pnpm start` for a production build.

| Variable | Usage |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL used by the server adapter. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Public Supabase configuration. The UI uses no browser RPC client. |
| `SUPABASE_SECRET_KEY` | Server-only Supabase credential with service-role access. |
| `DEMO_SNAPSHOT_PATH` | Optional server-side path to a snapshot. Defaults to `demo/demo-snapshot.json`. Relative paths resolve from the app directory. Supply the file at build time. |

The App Router renders live state through `get_trip_state`. Browser forms send same-origin POSTs to Next.js Server Actions, which call the public-schema RPCs through `src/lib/server/supabase-admin.ts`. A reverse proxy must preserve the browser-visible `Host` and provide the original request protocol. The session cookie is HTTP-only, SameSite=Lax, and Secure in production. It identifies one membership, which the server verifies against the token digest. The returned roster determines what controls appear, and Postgres enforces permissions. Switch trip clears the cookie. Leave trip records the departure through the RPC before clearing it.

Migration 04 grants the two-argument `join_trip` wrapper to the service role. If PostgREST denies the explicit clock and UUID overload or cannot find it, the adapter calls the granted wrapper and Postgres supplies both values.

The expense editor uses date-based suggestions, previews the equal split, and validates exact shares in integer paise without filling them in. The RPC remains authoritative. Writes and version conflicts trigger a fresh state read, as does tab focus. Create retries reuse the request UUID when the submitted fields match. The existing edit RPC uses optimistic versioning and has no request UUID parameter. Open route and expense editors retain the version they started with so concurrent changes surface as conflicts.

### Demo snapshot and settlement

`/demo` renders the committed closed-trip snapshot using the live trip and analysis components in read-only mode. `pnpm build` checks the selected JSON recursively for `session_token` keys. To replace the snapshot, capture the closed trip state and its analysis into `{ "state": ..., "close_analysis": ... }`, strip session tokens, and build again.

Settlement policy (approved by the author): the backend records the settlement provenance in `simplified`. It searches for an exact minimum-transfer plan for up to 22 nonzero balances and uses a greedy fallback beyond that or if the search reaches its time limit. The fallback can use a few more transfers. The UI calls either result “Settlement plan.”

### Browser verification

Run the app against a dedicated test project or deployment. The browser suite creates and closes fresh trips. It also opens the read-only demo.

```sh
pnpm exec playwright install chromium
E2E_BASE_URL=http://localhost:3000 pnpm e2e
E2E_BASE_URL=http://localhost:3000 scripts/screenshot.sh
```

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use an installed Chromium binary. Set `TRIPSPLIT_SCREENSHOTS` to choose the capture directory. The script defaults to `screenshots/` and captures the landing page, shared invite, all live trip sections, closed analysis, and demo at desktop and mobile sizes.

OpenAI Codex assisted with the Stage 3 UI, server actions, browser tests, and documentation.

Live deployment: Vercel (Next.js) on the Supabase backend; see repo About for the URL.

### Stage 4 expense refinement

The add and edit expense screen shows deterministic equal shares and validates manually entered exact shares to the paise. The ledger groups expenses by date, flags where travellers joined, and summarizes spending by category. Route write controls wait for the refreshed trip version before accepting another change.

OpenAI Codex assisted with the Stage 4 UI, route synchronization fix, and verification.

## Extra feature: settlement payments

After closing a trip, travellers can see how much of each planned transfer has been paid and what each person still owes or is owed. Either party can record a full or partial payment, including a departed member who still has their trip session. An active admin can record any planned transfer. The recorder or an active admin can void an entry, and voided entries stay in Payment history.

Payment records never change the stored settlement plan or the net balances captured at close. The read-only demo has no payment controls.

## Extra feature: UPI pay links

On an INR trip, each traveller can optionally save, change or clear their own UPI ID on the Members tab. Their UPI ID is visible only to trip members and stays out of the public demo and stored trip analysis.

On a closed trip, the payer and active admins can see a **Pay via UPI** link and a desktop QR code when the receiver has added a UPI ID and the transfer still has an outstanding amount. The link opens the payer’s UPI app and prefills the remaining amount. TripSplit does not process or confirm payments. After paying, the payer uses **Mark paid** to record the payment in TripSplit.

## Extra feature: scan your UPI QR

On the Members tab of an INR trip, choose **Upload your UPI QR** and select a PNG, JPEG or WebP up to 10 MB. TripSplit reads the code in your browser, shows the extracted UPI ID and any display name on the code, and saves the ID only when you confirm. The image never leaves your device. TripSplit stores only the confirmed UPI ID. You can always type and save your ID instead.

TripSplit refreshes when you return to the tab and checks for updates every 20 seconds while the tab is visible and the trip is closed or you’re on Members or Analysis. Refresh pauses during a pending write or while a text or file input or the expense editor has focus or unsaved changes. The demo has no QR upload or automatic refresh.

## Extra feature: trip budget

An active admin can set, edit or clear a total budget and optional category limits in Expenses while the trip is open. Members can view progress against each limit, with a daily pace for the remaining trip dates and a preview of near-budget or over-budget spending while adding an expense. The budget is read-only after close and appears in Analysis as “Budget vs actual.” All amounts use the trip’s base currency. The budget only informs travellers and expenses can still be saved above any limit.

## Extra feature: shareable recap

After closing a trip, an active admin can enable **Share trip recap** in Analysis and copy the public, read-only link. Sharing is off by default. The recap shows the trip name, route, dates, base currency, total, expense and traveller counts, traveller display names, spending highlights, and the stored settlement plan.

The recap never exposes UPI IDs or QR data, session tokens, invite codes, member IDs, emails, payment history, or budgets. Anyone with the link can open it without signing in. Use **Turn off sharing** to revoke access or **Regenerate link** to replace the URL and invalidate the old one.

