import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { topRecapHighlight, type TripRecap } from "../../src/lib/trip/recap";
import { computeBalances, settleBalances, splitEqual, splitExact, type Settlement } from "../../src/lib/money/money";

const database = process.env.DATABASE_URL;
assert.ok(database, "DATABASE_URL must point to a migrated local test database");
const psql = process.env.PSQL ?? "psql";
const args = ["-X", "-Atq", "-v", "ON_ERROR_STOP=1", "--dbname", database];
const literal = (text: string) => "'" + text.replaceAll("'", "''") + "'";
const uuidArray = (ids: string[]) => `array[${ids.map(literal).join(",")}]::uuid[]`;
const json = (data: unknown) => `${literal(JSON.stringify(data))}::jsonb`;

async function sql(query: string, role = "service_role"): Promise<string> {
  const db = spawn(psql, args);
  let output = "";
  let errors = "";
  db.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
  });
  db.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    errors += chunk;
  });
  db.stdin.on("error", () => {}); // psql may exit early on an intentional SQL error.
  db.stdin.end(`\\set VERBOSITY verbose\n${role ? `set role ${role};\n` : ""}${query}\n`);
  const [code] = await once(db, "close");
  if (code !== 0) throw new Error(errors.trim());
  return output.trim();
}

async function value<T>(query: string, role = "service_role"): Promise<T> {
  return JSON.parse(await sql(query, role)) as T;
}

type Session = { trip_id: string; join_code: string; session_token: string };
type Member = { id: string; name: string; joined_date: string; left_date: string | null };
type Split = { member_id: string; share_minor: number; included_by_override: boolean };
type ExpenseRow = { id: string; title: string; version: number; splits: Split[] };
type State = {
  trip: { status: string; route_version: number; close_analysis: Analysis | null };
  members: Member[];
  stops: { id: string; name: string; stay_duration: string }[];
  legs: { mode: string }[];
  expenses: ExpenseRow[];
  net_balances: Record<string, number>;
  recent_activity: { type: string; actor_name: string; created_at: string }[];
};
type Analysis = {
  total_paise: number;
  by_category: Record<string, number>;
  by_day: Record<string, number>;
  net_balances: Record<string, number>;
  settlement: Settlement;
};

const sharesOf = (expense: ExpenseRow) =>
  Object.fromEntries(expense.splits.map((split) => [split.member_id, split.share_minor]));

test("service RPCs have restricted grants and demo seeding requires database opt-in", async () => {
  const serviceFunctions = [
    "create_trip",
    "join_trip",
    "suggest_participants",
    "create_expense",
    "edit_expense",
    "delete_expense",
    "add_stop",
    "edit_stop",
    "remove_stop",
    "reorder_stops",
    "set_leg_mode",
    "leave_trip",
    "mark_left",
    "update_trip_settings",
    "set_member_role",
    "get_trip_state",
    "close_trip",
    "seed_demo_trip",
    "record_settlement_payment",
    "void_settlement_payment",
    "list_settlement_payments",
    "set_member_upi",
    "list_member_upi",
    "set_trip_budget",
    "get_trip_budget",
    "get_recap_share",
    "enable_recap_share",
    "disable_recap_share",
    "get_recap_by_token",
    "get_stop_suggestion",
    "suggestion_calls_today",
    "record_stop_suggestion",
  ];
  const exposed = await value<string[]>(
    `
    select jsonb_agg(distinct p.proname order by p.proname)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = any(array[${serviceFunctions.map(literal).join(",")}])
      and has_function_privilege('service_role', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute')
      and not has_function_privilege('authenticated', p.oid, 'execute')
      and p.prosecdef and 'search_path=public, pg_temp' = any(p.proconfig);
  `,
    "",
  );
  assert.deepEqual(exposed, serviceFunctions.sort());
  const leaked = await value<number>(
    `
    select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and (p.proname = any(array[${serviceFunctions.map(literal).join(",")}])
        or (p.proname like '\\_%' and 'search_path=public, pg_temp' = any(p.proconfig)))
      and (has_function_privilege('anon', p.oid, 'execute')
        or has_function_privilege('authenticated', p.oid, 'execute')
        or (not p.prosecdef and has_function_privilege('service_role', p.oid, 'execute')));
  `,
    "",
  );
  assert.equal(leaked, 0);

  // The demo opt-in flag table must not be writable by the API service role.
  await assert.rejects(
    sql(`insert into public._internal_flags(name, enabled) values ('demo_seed', true);`),
    /permission denied/,
  );
  await assert.rejects(
    sql(
      `
    delete from public._internal_flags where name = 'demo_seed';
    begin;
    set local role service_role;
    select * from public.create_trip('Guard',null,null,null,null,'INR','Admin')
    \\gset caller_
    select public.seed_demo_trip(:'caller_trip_id', :'caller_session_token');
  `,
      "",
    ),
    /PT403: Demo seeding is disabled/,
  );
});

test("demo RPC reproduces the exact Rajasthan trip and atomically closes it", async () => {
  const { before, after, analysis, retry, eligible } = await value<{
    before: State;
    after: State;
    analysis: Analysis;
    retry: Analysis;
    eligible: string[];
  }>(
    `
    begin;
    insert into public._internal_flags(name, enabled) values ('demo_seed', true);
    set local role service_role;
    select * from public.create_trip('Caller',null,null,null,null,'INR','Admin')
    \\gset caller_
    select public.seed_demo_trip(:'caller_trip_id', :'caller_session_token') as demo
    \\gset
    select :'demo'::jsonb->>'trip_id' as trip_id,
      :'demo'::jsonb#>>'{members,Aman,session_token}' as aman,
      :'demo'::jsonb#>>'{members,Neha,session_token}' as neha
    \\gset
    select public.get_trip_state(:'trip_id', :'neha') as before
    \\gset
    select public.close_trip(:'trip_id', :'aman') as analysis
    \\gset
    select jsonb_build_object('before', :'before'::jsonb, 'analysis', :'analysis'::jsonb,
      'after', public.get_trip_state(:'trip_id', :'neha'),
      'retry', public.close_trip(:'trip_id', :'neha'),
      'eligible', public.suggest_participants(:'trip_id', :'neha', date '2026-12-13'));
    rollback;
  `,
    "",
  );
  const ids = Object.fromEntries(before.members.map((member) => [member.name, member.id]));
  assert.equal(before.trip.status, "open");
  assert.equal(after.trip.status, "closed");
  assert.deepEqual(after.trip.close_analysis, analysis);
  assert.deepEqual(retry, analysis);
  assert.deepEqual(
    before.stops.map((stop) => stop.name),
    ["Delhi", "Jaipur", "Ajmer", "Pushkar", "Udaipur"],
  );
  assert.deepEqual(
    before.legs.map((leg) => leg.mode),
    ["train", "car", "car", "bus"],
  );
  assert.deepEqual(
    before.members.map((member) => member.joined_date),
    ["2026-12-12", "2026-12-12", "2026-12-12", "2026-12-15"],
  );
  assert.deepEqual(eligible, [ids.Aman, ids.Riya, ids.Karan]);
  assert.equal(
    before.recent_activity.find((event) => event.type === "reorder_stops")?.created_at.slice(0, 10),
    "2026-12-14",
  );
  assert.equal(before.expenses.length, 7);
  assert.ok(
    before.expenses.slice(0, 3).every((expense) => expense.splits.every((split) => split.member_id !== ids.Neha)),
  );
  assert.deepEqual(
    sharesOf(before.expenses.find((expense) => expense.title === "Chai")!),
    splitEqual(40000, [ids.Karan, ids.Riya, ids.Aman]),
  );
  assert.deepEqual(analysis.by_day, {
    "2026-12-12": 900000,
    "2026-12-13": 240000,
    "2026-12-14": 40000,
    "2026-12-15": 300000,
    "2026-12-16": 320000,
  });
  assert.deepEqual(analysis.by_category, { stay: 900000, food: 460000, activities: 320000, transport: 120000 });
  assert.equal(analysis.total_paise, 1800000);
  assert.deepEqual(analysis.net_balances, {
    [ids.Aman]: 511666,
    [ids.Riya]: -128333,
    [ids.Karan]: -428333,
    [ids.Neha]: 45000,
  });
  assert.equal(
    Object.values(analysis.net_balances).reduce((a, b) => a + b),
    0,
  );
  assert.deepEqual(analysis.net_balances, before.net_balances);
  assert.deepEqual(analysis.settlement, settleBalances(analysis.net_balances));
  const names = Object.fromEntries(Object.entries(ids).map(([name, id]) => [id, name]));
  assert.deepEqual(
    analysis.settlement.transfers.map(({ from, to, amountPaise }) => [names[from], names[to], amountPaise]).sort(),
    [
      ["Karan", "Aman", 428333],
      ["Riya", "Aman", 83333],
      ["Riya", "Neha", 45000],
    ],
  );
  assert.equal(after.recent_activity[0].type, "close_trip");
});

test("SQL exact split, equal rounding and settlement agree with the TypeScript implementation", async () => {
  const [a, b, c, d, e] = Array.from({ length: 5 }, randomUUID).sort();
  const selected = [c, b, a];
  const exact = { [a]: 200000, [b]: 180000, [c]: 70000 };
  const split = (amount: number, mode: string, participants: string[], shares?: Record<string, number>) =>
    `select jsonb_object_agg(member_id, share_minor) from public._split_shares(
      ${amount}, '${mode}', ${uuidArray(participants)}, ${shares ? json(shares) : "null"});`;
  for (const amount of [1, 40000, Number.MAX_SAFE_INTEGER]) {
    assert.deepEqual(await value(split(amount, "equal", selected), ""), splitEqual(amount, selected));
  }
  assert.deepEqual(await value(split(0, "exact", [a], { [a]: 0 }), ""), splitExact(0, { [a]: 0 }));
  const exactResult = await value<Record<string, number>>(split(450000, "exact", selected, exact), "");
  assert.deepEqual(exactResult, splitExact(450000, exact));
  const nets = { [d]: 0, [e]: 0, ...computeBalances([{ amountPaise: 450000, paidBy: a, splits: exactResult }]) };
  assert.deepEqual(nets, { [a]: 250000, [b]: -180000, [c]: -70000, [d]: 0, [e]: 0 });
  const sqlFixture = await value<{ ex: ExpenseRow; st: State }>(
    `
    begin;
    select * from public.create_trip('Five members',null,null,null,null,'INR','A','UTC',clock_timestamp(),'${a}')
    \\gset t_
    select count(j.member_id) as joined_count from (values ('B', '${b}'::uuid), ('C', '${c}'::uuid),
        ('D', '${d}'::uuid), ('E', '${e}'::uuid)) as m(name, id)
      cross join lateral public.join_trip(:'t_join_code', m.name, clock_timestamp(), m.id) j
    \\gset
    set local role service_role;
    select public.create_expense(:'t_trip_id', :'t_session_token', gen_random_uuid(), 'Exact shares',
      '${a}', 450000, (clock_timestamp() at time zone 'UTC')::date, 'other', 'exact',
      ${uuidArray(selected)}, ${json(exact)}) as ex
    \\gset
    select jsonb_build_object('ex', :'ex'::jsonb, 'st', public.get_trip_state(:'t_trip_id', :'t_session_token'));
    rollback;
  `,
    "",
  );
  assert.deepEqual(sharesOf(sqlFixture.ex), exactResult);
  assert.deepEqual(sqlFixture.st.net_balances, nets);
  for (const invalid of [
    { ...exact, [c]: 69999 },
    { ...exact, [c]: 70001 },
    { ...exact, [c]: 70000.5 },
  ]) {
    assert.throws(() => splitExact(450000, invalid));
    await assert.rejects(sql(split(450000, "exact", selected, invalid), ""), /PT400/);
  }
  await assert.rejects(sql(split(450000, "exact", selected, { ...exact, [d]: 0 }), ""), /PT400/);
  await assert.rejects(sql(split(1, "equal", [a, a]), ""), /PT400/);

  const fixtures = [
    nets,
    { [a]: 0, [b]: 0, [c]: 0 },
    { [a]: -3, [b]: -4, [c]: 5, [d]: 2 },
    { [a]: -1, [b]: 1, [c]: -2, [d]: 2 },
    Object.fromEntries(Array.from({ length: 24 }, randomUUID).map((id, i) => [id, i < 12 ? -1 : 1])),
  ];
  const plans = await value<Settlement[]>(
    `
    select jsonb_agg(public._settle_balances(fixture) order by ordinality)
    from jsonb_array_elements(${json(fixtures)}) with ordinality as f(fixture, ordinality);
  `,
    "",
  );
  assert.deepEqual(plans, fixtures.map(settleBalances));
});

// Keep the first transaction open until pg_stat_activity confirms the second
// connection is waiting on its row lock.
async function raceWrites(first: string, second: string, rejection: RegExp) {
  const holder = spawn(psql, args);
  const holderDone = once(holder, "close");
  let errors = "";
  holder.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    errors += chunk;
  });
  holder.stdin.on("error", () => {});
  const ready = new Promise<void>((resolve, reject) => {
    let seen = "";
    holder.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      seen += chunk;
      if (seen.includes("holder_ready")) resolve();
    });
    void holderDone.then(() => reject(new Error(errors || "Trip lock holder exited early")), reject);
  });
  const name = "tripsplit_race_" + randomUUID();
  holder.stdin.write(`begin; set local role service_role; ${first}\n\\echo holder_ready\n`);
  let contender: ReturnType<typeof assert.rejects> | undefined;
  try {
    await ready;
    contender = assert.rejects(sql(`set application_name = ${literal(name)}; ${second}`), rejection);
    void contender.catch(() => {});
    const deadline = Date.now() + 5000;
    while (true) {
      const waiting = await value<boolean>(
        `select to_jsonb(exists(select 1 from pg_stat_activity
        where application_name = ${literal(name)} and wait_event_type = 'Lock'));`,
        "",
      );
      if (waiting) break;
      assert.ok(Date.now() < deadline, "second write never waited on the trip lock");
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    holder.stdin.end("commit;\n");
    const [code] = await holderDone;
    assert.equal(code, 0, errors);
    await contender;
  } finally {
    if (!holder.stdin.writableEnded) holder.stdin.end("rollback;\n");
    await holderDone;
    if (contender) await contender.catch(() => {});
  }
}

test("persisted mid-trip join, refresh-sync, overrides and concurrent edits", async () => {
  // Use a simulated Day 1 for the admin so the actual join RPC runs on Day 3.
  const a = randomUUID();
  const session = await value<Session>(
    `
    select to_jsonb(t) from public.create_trip('Refresh', null, null, null, null,
      'INR', 'A', 'UTC', clock_timestamp() - interval '2 days', ${literal(a)}) t;
  `,
    "",
  );
  const { trip_id: trip, session_token: admin } = session;
  const state = (token: string) => value<State>(`select public.get_trip_state('${trip}', '${token}');`);
  const request = randomUUID();
  try {
    const initial = await state(admin);
    const day1 = initial.members[0].joined_date;
    const create = (
      token: string,
      id: string,
      title: string,
      payer: string,
      day: string,
      participants: string[],
      amount: number,
      shares?: Record<string, number>,
    ) =>
      `select public.create_expense('${trip}', '${token}', '${id}', ${literal(title)},
        '${payer}', ${amount}, '${day}', 'shopping', '${shares ? "exact" : "equal"}',
        ${uuidArray(participants)}, ${shares ? json(shares) : "null"});`;
    const original = create(admin, request, "Original", a, day1, [a], 40000);
    const expense = await value<ExpenseRow>(original);
    assert.deepEqual(await value(original), expense);
    assert.equal(expense.version, 1);
    await assert.rejects(sql(create(admin, request, "Conflict", a, day1, [a], 40000)), /PT409/);
    const snapshot = await state(admin);
    assert.equal(snapshot.expenses.length, 1);

    const { member_id: b, session_token: member } = await value<{ member_id: string; session_token: string }>(
      `select to_jsonb(j) from public.join_trip('${session.join_code}', 'B') j;`,
    );
    const fromAdmin = await state(admin);
    const fromMember = await state(member);
    const day3 = fromAdmin.members.find((row) => row.id === b)!.joined_date;
    assert.deepEqual(fromAdmin, fromMember);
    assert.deepEqual(fromMember.expenses, snapshot.expenses);
    assert.equal(fromMember.net_balances[b], 0);
    assert.equal(fromMember.recent_activity[0].type, "join_trip");
    await assert.rejects(state("0".repeat(64)), /PT401/);

    const suggest = (day: string) =>
      value<string[]>(`select to_jsonb(public.suggest_participants('${trip}', '${member}', '${day}'));`);
    assert.deepEqual(await suggest(day1), [a]);
    assert.deepEqual(await suggest(day3), [a, b].sort());
    assert.deepEqual((await state(member)).expenses, snapshot.expenses);
    await assert.rejects(
      sql(create(member, randomUUID(), "Backfill rejected", b, day1, [a, b], 100)),
      /PT403: Ineligible members: B/,
    );
    const backfill = await value<ExpenseRow>(create(member, randomUUID(), "Backfill", b, day1, [a], 100));
    assert.deepEqual(sharesOf(backfill), { [a]: 100 });
    assert.equal((await state(admin)).net_balances[b], 100); // Payer credit even when ineligible.
    const override = await value<ExpenseRow>(create(admin, randomUUID(), "Override", a, day1, [b], 100));
    assert.equal(override.splits[0].included_by_override, true);
    const shared = await value<ExpenseRow>(create(member, randomUUID(), "Today's expense", b, day3, [a, b], 451));
    assert.deepEqual(sharesOf(shared), splitEqual(451, [a, b]));
    assert.deepEqual(await state(admin), await state(member));

    const edit = (token: string, title: string) => `select public.edit_expense(
      '${trip}', '${token}', '${expense.id}', 1, '${title}', '${a}', 40001, '${day1}',
      'shopping', 'exact', ${uuidArray([a])}, ${json({ [a]: 40001 })}, 'new notes');`;
    await raceWrites(edit(admin, "Winning edit"), edit(member, "Stale edit"), /PT409: Expense version conflict/);
    const edited = (await state(member)).expenses.find((row) => row.id === expense.id)!;
    assert.equal(edited.title, "Winning edit");
    assert.equal(edited.version, 2);
    assert.deepEqual(sharesOf(edited), { [a]: 40001 });
    await sql(`select public.delete_expense('${trip}', '${member}', '${edited.id}', 2);`);
    assert.ok((await state(admin)).expenses.every((row) => row.id !== edited.id));

    const firstStop = await value<{ stop: { id: string }; route_version: number }>(`
      select public.add_stop('${trip}', '${member}', 1, 'Start', 0, stay_duration => interval '25 minutes');
    `);
    const secondStop = await value<typeof firstStop>(`
      select public.add_stop('${trip}', '${admin}', 2, 'Finish', 1);
    `);
    const order = uuidArray([secondStop.stop.id, firstStop.stop.id]);
    await assert.rejects(sql(`select public.reorder_stops('${trip}', '${member}', ${order}, 2);`), /PT409/);
    await sql(`select public.reorder_stops('${trip}', '${member}', ${order}, 3);`);
    const routed = await state(admin);
    assert.deepEqual(
      routed.stops.map((stop) => stop.name),
      ["Finish", "Start"],
    );
    assert.equal(routed.stops[1].stay_duration, "00:25:00");
    await sql(`select public.edit_stop('${trip}', '${member}', '${firstStop.stop.id}', 4, 'Middle', 0,
      stay_duration => interval '1 hour');`);
    const moved = await state(admin);
    assert.deepEqual(
      moved.stops.map((stop) => stop.name),
      ["Middle", "Finish"],
    );
    assert.equal(moved.stops[0].stay_duration, "01:00:00");
    await sql(`select public.remove_stop('${trip}', '${member}', '${secondStop.stop.id}', 5);`);
    assert.deepEqual((await state(admin)).legs, []);

    const beforeLeave = await state(admin);
    await assert.rejects(sql(`select public.mark_left('${trip}', '${member}', '${a}');`), /PT403/);
    await assert.rejects(sql(`select public.leave_trip('${trip}', '${admin}');`), /PT409/);
    await sql(`select public.set_member_role('${trip}', '${admin}', '${b}', 'admin');`);
    await sql(`select public.update_trip_settings('${trip}', '${member}', 'New name', '${day1}', '${day3}');`);
    await sql(`select public.set_member_role('${trip}', '${admin}', '${b}', 'member');`);
    const left = await sql(`select public.mark_left('${trip}', '${admin}', '${b}');`);
    assert.equal(await sql(`select public.leave_trip('${trip}', '${member}');`), left);
    assert.deepEqual((await state(member)).expenses, beforeLeave.expenses);
    assert.deepEqual(await suggest(day3), [a, b].sort()); // Leave day is inclusive.
    await assert.rejects(sql(create(member, randomUUID(), "Departed", b, day3, [b], 10)), /PT403/);

    const analysis = await value<Analysis>(`select public.close_trip('${trip}', '${admin}');`);
    assert.equal(analysis.total_paise, 651);
    assert.deepEqual((await state(member)).trip.close_analysis, analysis);
    await assert.rejects(sql(create(admin, randomUUID(), "Closed", a, day3, [a], 10)), /PT409/);
  } finally {
    await sql(
      `begin;
      delete from public.activity_log where trip_id = '${trip}';
      delete from public.expense_splits where trip_id = '${trip}';
      delete from public.expenses where trip_id = '${trip}';
      delete from public.stops where trip_id = '${trip}';
      delete from public.members where trip_id = '${trip}';
      delete from public.trips where id = '${trip}';
      commit;`,
      "",
    );
  }
});

test("closed-trip payments are authorized, idempotent, auditable and bounded by the frozen plan", async () => {
  const adminId = randomUUID();
  const session = await value<Session>(
    `
    select to_jsonb(t) from public.create_trip('Payments', null, null, null, null,
      'INR', 'Admin', 'UTC', clock_timestamp(), '${adminId}') t;
  `,
    "",
  );
  const { trip_id: trip, session_token: admin, join_code: code } = session;
  type Joined = { member_id: string; session_token: string };
  type Payment = { id: string; amount_minor: number; voided_at: string | null; voided_by_member_id: string | null };
  const join = (name: string) => value<Joined>(`select to_jsonb(j) from public.join_trip('${code}', '${name}') j;`);
  const list = (token: string) => value<Payment[]>(`select public.list_settlement_payments('${trip}', '${token}');`);
  try {
    const payer = await join("Payer");
    const recipient = await join("Recipient");
    const observer = await join("Observer");
    const from = payer.member_id;
    const to = recipient.member_id;
    const token = payer.session_token;
    const record = (actor: string, amount: number, request = randomUUID(), sender = from, receiver = to) =>
      `select public.record_settlement_payment('${trip}', '${actor}', '${sender}', '${receiver}', ${amount}, '${request}');`;
    const voidPayment = (actor: string, id: string) =>
      `select public.void_settlement_payment('${trip}', '${actor}', '${id}');`;
    const frozen = () =>
      sql(`select encode(jsonb_send(close_analysis), 'hex') from public.trips where id = '${trip}';`, "");

    await assert.rejects(sql(record(token, 5000)), /PT409: Payments can only be recorded on a closed trip/);
    await sql(`select public.create_expense('${trip}', '${recipient.session_token}', gen_random_uuid(),
      'Shared stay', '${to}', 5000, (clock_timestamp() at time zone 'UTC')::date, 'stay', 'equal', ${uuidArray([from])}, null);`);
    await sql(`select public.mark_left('${trip}', '${admin}', '${from}');`);
    await sql(`select public.close_trip('${trip}', '${admin}');`);
    const before = await frozen();
    assert.ok(before.length > 0);
    assert.deepEqual(await list(token), []);
    await assert.rejects(list("0".repeat(64)), /PT401/);
    await assert.rejects(
      sql(record(admin, 100, randomUUID(), to, from)),
      /PT400: This transfer is not in the settlement plan/,
    );
    await assert.rejects(sql(record(observer.session_token, 100)), /PT403/);
    await assert.rejects(sql(record(token, 0)), /PT400/);

    const request = randomUUID();
    const part = await value<Payment>(record(token, 2000, request));
    assert.equal(part.amount_minor, 2000);
    assert.deepEqual(await value(record(token, 2000, request)), part);
    await assert.rejects(sql(record(token, 2001, request)), /PT409: This payment request was already used/);
    await assert.rejects(sql(record(token, 3001)), /PT409: That is more than is still owed/);

    const full = await value<Payment>(record(recipient.session_token, 3000));
    assert.equal(full.amount_minor, 3000);
    assert.deepEqual(
      (await list(observer.session_token)).map(({ id }) => id),
      [full.id, part.id],
    );
    await assert.rejects(sql(record(token, 1)), /PT409: That is more than is still owed/);
    await assert.rejects(sql(voidPayment(recipient.session_token, part.id)), /PT403/);
    const voided = await value<Payment>(voidPayment(token, part.id));
    assert.ok(voided.voided_at);
    assert.equal(voided.voided_by_member_id, from);
    assert.deepEqual(await value(voidPayment(admin, part.id)), voided);
    assert.deepEqual(await value(record(token, 2000, request)), voided);

    await raceWrites(record(admin, 2000), record(token, 2000), /PT409: That is more than is still owed/);
    const history = await list(admin);
    assert.equal(history.length, 3);
    assert.equal(
      history.filter((row) => !row.voided_at).reduce((sum, row) => sum + row.amount_minor, 0),
      5000,
    );
    assert.equal(await frozen(), before);
  } finally {
    await sql(
      `begin;
      delete from public.settlement_payments where trip_id = '${trip}';
      delete from public.activity_log where trip_id = '${trip}';
      delete from public.expense_splits where trip_id = '${trip}';
      delete from public.expenses where trip_id = '${trip}';
      delete from public.members where trip_id = '${trip}';
      delete from public.trips where id = '${trip}';
      commit;`,
      "",
    );
  }
});

test("UPI IDs belong to the caller and stay scoped to their INR trip", async () => {
  const create = (currency: string) =>
    value<Session>(
      `select to_jsonb(t) from public.create_trip('UPI test', null, null, null, null, '${currency}', 'Admin') t;`,
    );
  const primary = await create("INR");
  const other = await create("INR");
  const nonInr = await create("USD");
  const trip = primary.trip_id;
  const state = (session: Session) =>
    value<State>(`select public.get_trip_state('${session.trip_id}', '${session.session_token}');`);
  const list = (session: Session) =>
    value<Record<string, string>>(`select public.list_member_upi('${session.trip_id}', '${session.session_token}');`);
  const set = (session: Session, vpa: string | null) =>
    sql(
      `select public.set_member_upi('${session.trip_id}', '${session.session_token}', ${vpa === null ? "null" : literal(vpa)});`,
    );
  const frozen = () =>
    sql(
      `select encode(jsonb_send(close_analysis), 'hex')
    from public.trips where id = '${trip}';`,
      "",
    );
  try {
    const recipient = await value<{ member_id: string; session_token: string }>(
      `select to_jsonb(j) from public.join_trip('${primary.join_code}', 'Recipient') j;`,
    );
    const recipientSession = { ...primary, session_token: recipient.session_token };
    const adminId = (await state(primary)).members.find(({ name }) => name === "Admin")!.id;
    const otherId = (await state(other)).members[0].id;
    await sql(`select public.mark_left('${trip}', '${primary.session_token}', '${recipient.member_id}');`);
    await sql(`select public.close_trip('${trip}', '${primary.session_token}');`);
    const before = await frozen();
    assert.ok(before.length > 0);

    assert.deepEqual(await list(recipientSession), {});
    await set(recipientSession, " \tRecipient.Name@Bank2\n ");
    await set(primary, "admin@testbank");
    await set(other, "other@testbank");
    assert.deepEqual(await list(recipientSession), {
      [recipient.member_id]: "Recipient.Name@Bank2",
      [adminId]: "admin@testbank",
    });
    assert.deepEqual(await list(other), { [otherId]: "other@testbank" });
    await assert.rejects(list({ ...primary, session_token: other.session_token }), /PT401/);
    await assert.rejects(set({ ...primary, session_token: other.session_token }, "foreign@bank"), /PT401/);
    await assert.rejects(
      sql(`select public.set_member_upi('${trip}', '${primary.session_token}',
      '${recipient.member_id}', 'forged@bank');`),
      /42883/,
    );
    await assert.rejects(sql(`update public.member_upi set upi_id = 'forged@bank';`), /42501/);
    await assert.rejects(set(nonInr, "someone@testbank"), /PT400/);
    assert.deepEqual(await list(nonInr), {});

    for (const invalid of [
      "a@bank",
      "foo@9bank",
      "foo@bad-bank",
      "foo@@bank",
      "foo@bank\nother",
      `${"a".repeat(257)}@bank`,
      `foo@${"b".repeat(65)}`,
    ]) {
      await assert.rejects(set(recipientSession, invalid), /PT400/);
    }
    assert.equal((await list(primary))[recipient.member_id], "Recipient.Name@Bank2");
    const longest = `${"a".repeat(256)}@${"b".repeat(64)}`;
    // The table limits the total length to 320 even though the pattern allows 321.
    await assert.rejects(set(recipientSession, longest), /PT400/);
    await set(recipientSession, longest.slice(0, -1));
    assert.equal((await list(primary))[recipient.member_id], longest.slice(0, -1));

    await set(recipientSession, "  ");
    await set(primary, null);
    assert.deepEqual(await list(primary), {});
    assert.equal(await frozen(), before);
  } finally {
    const ids = [primary.trip_id, other.trip_id, nonInr.trip_id].map(literal).join(", ");
    await sql(
      `begin;
      delete from public.member_upi where trip_id in (${ids});
      delete from public.activity_log where trip_id in (${ids});
      delete from public.members where trip_id in (${ids});
      delete from public.trips where id in (${ids});
      commit;`,
      "",
    );
  }
});

test("trip budgets are validated, trip-scoped and read-only after close", async () => {
  const create = (name: string) =>
    value<Session>(`select to_jsonb(t) from public.create_trip('${name}', null, null, null, null, 'USD', 'Admin') t;`);
  const trip = await create("Budget test");
  const other = await create("Other budget test");
  const admin = trip.session_token;
  const set = (token: string, total: string, limits: string) =>
    sql(`select public.set_trip_budget('${trip.trip_id}', '${token}', ${total}, ${limits});`);
  const get = (token: string, id = trip.trip_id) =>
    value(`select coalesce(public.get_trip_budget('${id}', '${token}'), 'null'::jsonb);`);
  const frozen = () =>
    sql(`select encode(jsonb_send(close_analysis), 'hex') from public.trips where id = '${trip.trip_id}';`, "");
  try {
    const member = await value<{ session_token: string }>(
      `select to_jsonb(j) from public.join_trip('${trip.join_code}', 'Traveller') j;`,
    );
    assert.equal(await get(admin), null);
    await assert.rejects(sql("select * from public.trip_budget"), /permission denied/);
    await assert.rejects(set(member.session_token, "10000", json({ food: 2500 })), /PT403/);
    await assert.rejects(get(other.session_token), /PT401/);
    await assert.rejects(get(member.session_token, other.trip_id), /PT401/);
    for (const invalid of [
      json({ fuel: 10 }),
      json({ food: 0 }),
      json({ food: -1 }),
      json({ food: 1.5 }),
      json({ food: "10" }),
      json({ food: null }),
      json([]),
      "'{\"food\":9223372036854775808}'::jsonb",
    ])
      await assert.rejects(set(admin, "10000", invalid), /PT400/);
    await assert.rejects(set(admin, "0", json({ food: 2500 })), /PT400/);

    await set(admin, "10000", json({ food: 2500 }));
    assert.deepEqual(await get(member.session_token), { total_minor: "10000", category_minor: { food: "2500" } });
    assert.equal(await get(other.session_token, other.trip_id), null);
    await set(admin, "null", "'{\"stay\":9223372036854775807}'::jsonb");
    assert.deepEqual(await get(admin), { total_minor: null, category_minor: { stay: "9223372036854775807" } });
    await set(admin, "null", "'{}'::jsonb");
    assert.equal(await get(member.session_token), null);
    await set(admin, "9223372036854775807", "null");
    const beforeClose = await get(admin);
    assert.deepEqual(beforeClose, { total_minor: "9223372036854775807", category_minor: {} });
    await sql(`select public.close_trip('${trip.trip_id}', '${admin}');`);
    const before = await frozen();
    assert.ok(before);
    await assert.rejects(set(admin, "500", "null"), /PT409/);
    await assert.rejects(set(admin, "null", "null"), /PT409/);
    assert.deepEqual(await get(member.session_token), beforeClose);
    assert.equal(await frozen(), before);
  } finally {
    const ids = literal(trip.trip_id) + "," + literal(other.trip_id);
    await sql(
      `begin;
      delete from public.trip_budget where trip_id in (${ids});
      delete from public.activity_log where trip_id in (${ids});
      delete from public.members where trip_id in (${ids});
      delete from public.trips where id in (${ids});
      commit;`,
      "",
    );
  }
});

test("recap sharing is admin-only and projects a revocable public snapshot", async () => {
  const {
    trip_id: trip,
    session_token: admin,
    join_code: code,
  } = await value<Session>(
    "select to_jsonb(t) from public.create_trip('Recap RPC', 'Delhi', 'Jaipur', null, null, 'INR', 'Aman') t;",
  );
  const member = await value<{ member_id: string; session_token: string }>(
    `select to_jsonb(m) from public.join_trip('${code}', 'Riya') m;`,
  );
  const call = (name: string, token = admin) => `select public.${name}('${trip}', '${token}');`;
  const enable = (token = admin) => sql(call("enable_recap_share", token));
  const status = () => sql(call("get_recap_share"));
  const recap = async (token: string) => {
    const result = await sql(`select public.get_recap_by_token(${literal(token)});`);
    return result ? (JSON.parse(result) as TripRecap) : null;
  };
  const frozen = () =>
    sql(`select encode(jsonb_send(close_analysis), 'hex') from public.trips where id = '${trip}';`, "");
  const upi = "aman.recap@demobank";
  try {
    await assert.rejects(enable(), /PT409/);
    await assert.rejects(sql("select * from public.trip_recap_share;"), /permission denied/);
    const initial = await value<State>(call("get_trip_state"));
    const aman = initial.members.find(({ name }) => name === "Aman")!.id;
    const date = await sql("select (clock_timestamp() at time zone 'UTC')::date;");
    await sql(`select public.set_member_upi('${trip}', '${admin}', '${upi}');
      select public.set_trip_budget('${trip}', '${admin}', 76543, '{}');
      select public.create_expense('${trip}', '${admin}', gen_random_uuid(), 'Private expense title',
        '${aman}', 5000, '${date}', 'stay', 'equal', ${uuidArray([member.member_id])}, null);`);
    await sql(call("close_trip"));
    const before = await frozen();
    await sql(
      `select public.record_settlement_payment('${trip}', '${admin}', '${member.member_id}', '${aman}', 1000, gen_random_uuid());`,
    );
    assert.equal(await status(), "");
    await assert.rejects(enable(member.session_token), /PT403/);
    await assert.rejects(sql(call("disable_recap_share", member.session_token)), /PT403/);
    await assert.rejects(sql(call("get_recap_share", member.session_token)), /PT403/);
    assert.equal(await recap("0".repeat(64)), null);

    const first = await enable();
    assert.match(first, /^[a-f0-9]{64}$/);
    assert.equal(await status(), first);
    const spender = topRecapHighlight([
      { name: "Riya", paise: 0 },
      { name: "Aman", paise: 5000 },
    ]);
    const publicRecap = await recap(first);
    const { expenses: history, ...recapWithoutHistory } = publicRecap!;
    assert.equal(history?.length, 1);
    assert.equal(history![0].title, "Private expense title");
    assert.equal(history![0].paid_by, "Aman");
    assert.equal(history![0].amount_paise, 5000);
    assert.equal(
      history![0].split.reduce((sum, { paise }) => sum + paise, 0),
      5000,
    );
    assert.deepEqual(recapWithoutHistory, {
      name: "Recap RPC",
      route: ["Delhi", "Jaipur"],
      start_date: null,
      end_date: null,
      base_currency: "INR",
      total_paise: 5000,
      expense_count: 1,
      travellers: ["Aman", "Riya"],
      biggest_spender: spender,
      costliest_day: { name: date, paise: 5000 },
      top_category: { name: "stay", paise: 5000 },
      settlement_plan: [{ from: "Riya", to: "Aman", paise: 5000 }],
    });
    const raw = JSON.stringify(publicRecap);
    for (const forbidden of [
      trip,
      code,
      admin,
      member.session_token,
      aman,
      member.member_id,
      upi,
      "76543",
      "upi",
      "qr",
      "session_token",
      "join_code",
      "member_id",
      "email",
      "payment",
      "budget",
    ]) {
      assert.ok(!raw.includes(forbidden), `Unexpected recap data: ${forbidden}`);
    }

    const second = await enable();
    assert.notEqual(second, first);
    assert.equal(await recap(first), null);
    assert.deepEqual(await recap(second), publicRecap);
    await sql(call("disable_recap_share"));
    assert.equal(await status(), "");
    assert.equal(await recap(second), null);
    const third = await enable();
    assert.notEqual(third, second);
    assert.deepEqual(await recap(third), publicRecap);
    assert.equal(await frozen(), before);
    assert.equal(
      await sql(
        `
      begin;
      update public.trips set status = 'open', closed_at = null where id = '${trip}';
      set local role service_role;
      select coalesce(public.get_recap_by_token('${third}'), 'null'::jsonb);
      rollback;`,
        "",
      ),
      "null",
    );
  } finally {
    await sql(
      `begin;
      delete from public.trip_recap_share where trip_id = '${trip}';
      delete from public.trip_budget where trip_id = '${trip}';
      delete from public.member_upi where trip_id = '${trip}';
      delete from public.settlement_payments where trip_id = '${trip}';
      delete from public.activity_log where trip_id = '${trip}';
      delete from public.expense_splits where trip_id = '${trip}';
      delete from public.expenses where trip_id = '${trip}';
      delete from public.stops where trip_id = '${trip}';
      delete from public.members where trip_id = '${trip}';
      delete from public.trips where id = '${trip}';
      commit;`,
      "",
    );
  }
});
