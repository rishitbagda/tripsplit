import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FormError,
  parseBudgetForm,
  parseExpenseForm,
  parseLegMode,
  parseMemberRole,
  parsePaymentForm,
  parseRecapShareOperation,
  parseStopForm,
  parseTripDates,
  parseUpiId,
} from "../../src/lib/trip/trip-forms";

function formWith(fields: Record<string, string | string[]>) {
  const form = new FormData();
  for (const [key, field] of Object.entries(fields)) {
    for (const value of typeof field === "string" ? [field] : field) form.append(key, value);
  }
  return form;
}

test("trip dates allow blanks but reject impossible or reversed dates", () => {
  assert.deepEqual(parseTripDates(formWith({})), { start_date: null, end_date: null });
  assert.deepEqual(parseTripDates(formWith({ start_date: " 2028-02-29 ", end_date: "2028-02-29" })), {
    start_date: "2028-02-29",
    end_date: "2028-02-29",
  });
  assert.throws(() => parseTripDates(formWith({ start_date: "2026-02-29" })), FormError);
  assert.throws(() => parseTripDates(formWith({ start_date: "2026-12-09", end_date: "2026-12-08" })), FormError);
});

const expenseFields = {
  title: " Breakfast ",
  paid_by: "a",
  amount: "10.01",
  expense_date: "2026-12-08",
  category: "food",
  split_mode: "equal",
  participant_ids: ["b", "a"],
  notes: " ",
  is_fixed: "",
};

test("expense forms preserve participant order and exact paise", () => {
  assert.deepEqual(parseExpenseForm(formWith(expenseFields)), {
    title: "Breakfast",
    paid_by: "a",
    amount_paise: 1001,
    expense_date: "2026-12-08",
    category: "food",
    split_mode: "equal",
    participant_ids: ["b", "a"],
    exact_shares: null,
    notes: null,
    is_fixed: true,
  });
  const exactFields = { ...expenseFields, split_mode: "exact", "share-a": "10.01", "share-b": "0" };
  assert.deepEqual(parseExpenseForm(formWith(exactFields)).exact_shares, { a: 1001, b: 0 });
  assert.throws(() => parseExpenseForm(formWith({ ...exactFields, "share-a": "10" })), /Exact amounts must add up/);
  assert.throws(() => parseExpenseForm(formWith({ ...exactFields, "share-b": "" })), /Exact amounts must add up/);
  assert.throws(() => parseExpenseForm(formWith({ ...expenseFields, category: "unknown" })), FormError);
});

test("stop forms normalize schedules and reject invalid input", () => {
  assert.deepEqual(parseStopForm(formWith({ name: " Delhi ", position: "2", planned_arrival: "2026-12-08T10:30" })), {
    name: "Delhi",
    position: 2,
    planned_arrival: "2026-12-08T10:30:00.000Z",
    planned_departure: null,
    stay_duration: null,
    notes: null,
  });
  assert.throws(
    () => parseStopForm(formWith({ name: "Delhi", position: "0", planned_departure: "later" })),
    /valid stop schedule/,
  );
});

test("payment forms preserve the request ID and reject invalid amounts", () => {
  assert.deepEqual(parsePaymentForm(formWith({ amount: "12.03", request_id: "request" })), {
    p_amount_minor: 1203,
    p_request_id: "request",
  });
  assert.throws(() => parsePaymentForm(formWith({ amount: "1.001", request_id: "request" })), /positive amount/);
  assert.throws(() => parsePaymentForm(formWith({ amount: "1.00" })), /required fields/);
});

test("budget forms preserve bigint limits and clear stale fields", () => {
  assert.deepEqual(parseBudgetForm(formWith({ total: "92233720368547758.07", stay: "2.50", food: " " })), {
    totalLimit: "9223372036854775807",
    categoryLimits: [["stay", "250"]],
  });
  assert.deepEqual(parseBudgetForm(formWith({ total: "invalid", food: "0" }), true), {
    totalLimit: null,
    categoryLimits: [],
  });
  assert.throws(() => parseBudgetForm(formWith({ total: "92233720368547758.08" })), /positive budget amounts/);
});

test("member and route forms accept the supported choices and an empty UPI ID", () => {
  assert.equal(parseMemberRole(formWith({ role: "admin" })), "admin");
  assert.equal(parseLegMode(formWith({ mode: "train" })), "train");
  assert.equal(parseUpiId(formWith({ upi_id: " foo@bank " })), "foo@bank");
  assert.equal(parseUpiId(formWith({ upi_id: "" })), null);
  assert.throws(() => parseMemberRole(formWith({ role: "owner" })), FormError);
  assert.throws(() => parseLegMode(formWith({ mode: "rocket" })), FormError);
  assert.throws(() => parseUpiId(formWith({ upi_id: "foo" })), FormError);
});

test("stop positions reject invalid inputs and accept zero", () => {
  const fields = { name: "Delhi" };
  assert.equal(parseStopForm(formWith({ ...fields, position: "0" })).position, 0);
  for (const position of ["", " ", "NaN", "1.5", "-1", "9007199254740992"]) {
    assert.throws(() => parseStopForm(formWith({ ...fields, position })), FormError);
  }
  assert.throws(() => parseStopForm(formWith(fields)), FormError);
});

test("recap share operations map only enable and disable to an RPC", () => {
  assert.equal(parseRecapShareOperation("enable"), "enable_recap_share");
  assert.equal(parseRecapShareOperation("disable"), "disable_recap_share");
  for (const invalid of ["", "rotate", null, undefined, 0, ["enable"]]) {
    assert.throws(() => parseRecapShareOperation(invalid), FormError);
  }
});
