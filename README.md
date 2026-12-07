# TripSplit

TripSplit is a collaborative group-trip expense splitter for PromptWars x CodersOfIITP (GDG IIT Patna x Hack2Skill). This backend uses Supabase Postgres for transactional RPCs and a TypeScript library for deterministic money calculations. Amounts and shares are integer paise.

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

The App Router renders live state through `get_trip_state`. Browser forms send same-origin POSTs to Next.js Server Actions, which call the public-schema RPCs through `lib/supabase-admin.ts`. A reverse proxy must preserve the browser-visible `Host` and provide the original request protocol. The session cookie is HTTP-only, SameSite=Lax, and Secure in production. It identifies one membership, which the server verifies against the token digest. The returned roster determines what controls appear, and Postgres enforces permissions. Switch trip clears the cookie. Leave trip records the departure through the RPC before clearing it.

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
