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
