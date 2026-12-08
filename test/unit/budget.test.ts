import assert from "node:assert/strict";
import { test } from "node:test";
import {
  budgetPace,
  budgetProgress,
  budgetSpend,
  budgetStatus,
  parseBudgetAmount,
  projectedBudgetWarning,
} from "../../src/lib/money/budget";

test("budget usage and warning boundaries are exact to the paisa", () => {
  for (const [spent, state, basisPoints, remaining, over] of [
    [7_999n, "ok", 7_999n, 2_001n, 0n],
    [8_000n, "near", 8_000n, 2_000n, 0n],
    [10_000n, "near", 10_000n, 0n, 0n],
    [10_001n, "over", 10_001n, 0n, 1n],
  ] as const) {
    assert.deepEqual(budgetStatus(spent, 10_000n), { spent, limit: 10_000n, state, basisPoints, remaining, over });
  }
  assert.equal(budgetStatus(1n, null).state, "none");
  assert.equal(budgetStatus(799_999_999_999_999_999n, 1_000_000_000_000_000_000n).state, "ok");
});

test("category limits use category spend and total uses the full ledger", () => {
  const spend = budgetSpend([
    { category: "food", amount_minor: 4_000 },
    { category: "food", amount_minor: 4_001 },
    { category: "stay", amount_minor: 2_000 },
  ]);
  const progress = budgetProgress({ total_minor: "12501", category_minor: { food: "8000", transport: "9000" } }, spend);
  assert.equal(progress.total.spent, 10_001n);
  assert.equal(progress.total.state, "near");
  assert.deepEqual(
    progress.categories.map(({ category, state, spent }) => [category, state, spent]),
    [
      ["food", "over", 8_001n],
      ["transport", "ok", 0n],
    ],
  );
  assert.equal(budgetProgress({ total_minor: null, category_minor: { food: "8000" } }, spend).total.state, "none");
});

test("pace includes today and rounds down in minor units across calendar days", () => {
  const start = "2026-03-07";
  const end = "2026-03-09";
  assert.deepEqual(budgetPace(100n, start, start, end), { days: 3n, perDay: 33n });
  assert.deepEqual(budgetPace(1n, end, start, end), { days: 1n, perDay: 1n });
  assert.equal(budgetPace(100n, "2026-03-06", start, end), null);
  assert.equal(budgetPace(100n, "2026-03-10", start, end), null);
  assert.equal(budgetPace(100n, start, start, null), null);
});

test("budget amounts parse exactly up to the database bigint maximum", () => {
  assert.equal(parseBudgetAmount("120.1"), "12010");
  assert.equal(parseBudgetAmount("0.01"), "1");
  assert.equal(parseBudgetAmount("92233720368547758.07"), "9223372036854775807");
  for (const bad of ["0", "-1", "1.001", "92233720368547758.08", "1e3"]) assert.equal(parseBudgetAmount(bad), null);
});

test("expense preview uses the selected category and prefers a total overage", () => {
  const budget = { total_minor: "10000", category_minor: { food: "5000" } };
  const expenses = [{ category: "food", amount_minor: 3_999 }] as const;
  assert.equal(projectedBudgetWarning(budget, expenses, "food", 0), null);
  assert.deepEqual(projectedBudgetWarning(budget, expenses, "food", 1), { state: "near" });
  assert.equal(projectedBudgetWarning(budget, expenses, "stay", 1_002), null);
  assert.deepEqual(projectedBudgetWarning(budget, expenses, "food", 1_002), {
    state: "over",
    over: 1n,
    category: "food",
  });
  assert.deepEqual(projectedBudgetWarning(budget, expenses, "food", 6_002), { state: "over", over: 1n });
});
