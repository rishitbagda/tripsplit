# TripSplit

TripSplit is a collaborative group-trip expense splitter for PromptWars x CodersOfIITP (GDG IIT Patna x Hack2Skill).

Stage 1 provides a pure TypeScript money library, a Supabase Postgres schema, and two transactional RPCs. The settlement function throws a stage 2 placeholder error.

## Unit tests

Use Node 20 and pnpm. The suite compiles the TypeScript and runs with Node's built-in test runner. It needs no database or environment variables.

```sh
pnpm install --frozen-lockfile
pnpm test
```

The tests cover parsing, formatting, split validation, payer credits, safe-integer limits, and both acceptance ledgers. `computeBalances(expenses)` returns balances for members it encounters as payers or in splits. For a complete roster, use `Object.hasOwn(balances, memberId) ? balances[memberId] : 0` for each roster member.

## Supabase

Apply the SQL files in `supabase/migrations` in filename order. They use Supabase's `anon`, `authenticated`, and `service_role` roles and the standard `extensions` schema for pgcrypto. Copy the placeholders in `.env.example` into your local environment as needed. Keep the service role key server-side.

Call `create_trip` and `join_trip` using the service role. Creation returns `trip_id`, `join_code`, and `session_token`. Joining returns `member_id` and `session_token`. Join codes are case-sensitive, and members' join dates use UTC. The database stores the SHA-256 digest of each hex session token. Keep the returned token out of logs.

Stage 2 edits should carry an expected version and use one RPC to compare the version, reject mismatches, and increment the version on a successful edit.

## AI assistance

OpenAI Codex assisted with the Stage 1 implementation, tests, SQL migrations, and documentation.
