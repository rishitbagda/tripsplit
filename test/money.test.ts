import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeBalances,
  formatAmount,
  parseAmount,
  settleBalances,
  splitEqual,
  splitExact,
  type Expense,
} from "../lib/money";

const sum = (values: Record<string, number>) =>
  Object.values(values).reduce((total, value) => total + value, 0);

test("parses and formats paise exactly, including the safe integer boundary", () => {
  assert.equal(parseAmount("2400"), 240000);
  assert.equal(parseAmount("237.50"), 23750);
  assert.equal(parseAmount("237.5"), 23750);
  assert.equal(parseAmount("90071992547409.91"), Number.MAX_SAFE_INTEGER);
  assert.equal(formatAmount(240000), "2,400.00");
  assert.equal(formatAmount(-23750), "-237.50");
  assert.equal(formatAmount(0), "0.00");
  assert.equal(formatAmount(Number.MAX_SAFE_INTEGER), "90,071,992,547,409.91");

  for (const input of ["10.999", "-5", "abc", "", "0", "0.00", "90071992547409.92", "2\n"]) {
    assert.throws(() => parseAmount(input), input);
  }
  assert.throws(() => formatAmount(0.5));
});

test("equal splits assign remainder paise in ascending member ID order", () => {
  const members = ["C", "B", "A"];
  const fourHundred = splitEqual(parseAmount("400.00"), members);
  assert.deepEqual(fourHundred, { A: 13334, B: 13333, C: 13333 });
  assert.equal(sum(fourHundred), 40000);

  const thousand = splitEqual(parseAmount("1000"), members);
  assert.deepEqual(thousand, { A: 33334, B: 33333, C: 33333 });
  assert.equal(sum(thousand), 100000);
  assert.equal(sum(splitEqual(Number.MAX_SAFE_INTEGER, members)), Number.MAX_SAFE_INTEGER);
  assert.deepEqual(splitEqual(1, members), { A: 1, B: 0, C: 0 });
});

test("split validation rejects empty inputs, duplicate IDs and invalid paise", () => {
  assert.throws(() => splitEqual(300, []));
  assert.throws(() => splitEqual(300, ["A", "A"]));
  for (const invalid of [0, -1, 1.5, 2 ** 53]) {
    assert.throws(() => splitEqual(invalid, ["A"]));
  }
  assert.throws(() => splitExact(300, {}));
  assert.throws(() => splitExact(300, { A: 299 }));
  assert.throws(() => splitExact(300, { A: -1, B: 301 }));
  assert.throws(() => splitExact(300, { A: 0.5, B: 299.5 }));
  assert.throws(() => splitExact(Number.MAX_SAFE_INTEGER, { A: Number.MAX_SAFE_INTEGER, B: 1 }));
  assert.deepEqual(splitExact(300, { A: 300, B: 0 }), { A: 300, B: 0 });
});

test("the payer receives the full credit and their own share nets out", () => {
  assert.deepEqual(
    computeBalances([{ amountPaise: 900, paidBy: "A", splits: { A: 300, B: 600 } }]),
    { A: 600, B: -600 },
  );
  assert.deepEqual(
    computeBalances([{ amountPaise: 900, paidBy: "A", splits: { B: 900 } }]),
    { A: 900, B: -900 },
  );
  assert.deepEqual(computeBalances([]), {});
});

test("balance computation rejects invalid splits and running ledger overflow", () => {
  assert.throws(
    () => computeBalances([{ amountPaise: 900, paidBy: "A", splits: { B: 899 } }]),
    /sum to the expense amount/,
  );

  const amountPaise = Number.MAX_SAFE_INTEGER;
  const expense = { amountPaise, paidBy: "A", splits: { A: amountPaise } };
  assert.deepEqual(computeBalances([expense]), { A: 0 });
  assert.throws(
    () => computeBalances([expense, { amountPaise: 1, paidBy: "B", splits: { B: 1 } }]),
    /safe integer range/,
  );
});

test("demo trip ledger produces the expected net balances", () => {
  const members = ["Aman", "Riya", "Karan", "Neha"];
  const [aman, riya, karan, neha] = members;
  const firstThree = members.slice(0, 3);
  const fixtures: [string, string, string[]][] = [
    ["9000", aman, firstThree],
    ["2400", riya, firstThree],
    ["400", aman, firstThree],
    ["1200", karan, members],
    ["1800", riya, members],
    ["2000", neha, members],
    ["1200", aman, members],
  ];
  const expenses: Expense[] = fixtures.map(([amount, paidBy, participants]) => {
    const amountPaise = parseAmount(amount);
    return { amountPaise, paidBy, splits: splitEqual(amountPaise, participants) };
  });
  const balances = computeBalances(expenses);
  assert.deepEqual(balances, { Aman: 511666, Riya: -128333, Karan: -428333, Neha: 45000 });
  assert.equal(sum(balances), 0);
});

test("unequal split preserves the exact shares and excluded members have zero balances", () => {
  const members = ["A", "B", "C", "D", "E"];
  const amountPaise = 450000;
  const splits = splitExact(amountPaise, { A: 200000, B: 180000, C: 70000 });
  const ledger = computeBalances([{ amountPaise, paidBy: "A", splits }]);
  const balances = Object.fromEntries(
    members.map((id) => [id, Object.hasOwn(ledger, id) ? ledger[id] : 0]),
  );
  assert.deepEqual(balances, { A: 250000, B: -180000, C: -70000, D: 0, E: 0 });
  assert.equal(sum(balances), 0);
  assert.throws(() => splitExact(amountPaise, { ...splits, C: 69999 }));
});

test("settlement has the stage 2 placeholder", () => {
  assert.throws(() => settleBalances({}), new Error("settlement algorithm lands in stage 2"));
});
