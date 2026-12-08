import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeBalances,
  formatAmount,
  parseAmount,
  settleBalances,
  settlementProgress,
  splitEqual,
  splitExact,
  type Expense,
  type Transfer,
} from "../../src/lib/money/money";
import { isValidVpa, upiPayLink } from "../../src/lib/money/upi";

const sum = (values: Record<string, number>) => Object.values(values).reduce((total, value) => total + value, 0);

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
  assert.deepEqual(computeBalances([{ amountPaise: 900, paidBy: "A", splits: { A: 300, B: 600 } }]), {
    A: 600,
    B: -600,
  });
  assert.deepEqual(computeBalances([{ amountPaise: 900, paidBy: "A", splits: { B: 900 } }]), { A: 900, B: -900 });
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
  const balances = Object.fromEntries(members.map((id) => [id, Object.hasOwn(ledger, id) ? ledger[id] : 0]));
  assert.deepEqual(balances, { A: 250000, B: -180000, C: -70000, D: 0, E: 0 });
  assert.equal(sum(balances), 0);
  assert.throws(() => splitExact(amountPaise, { ...splits, C: 69999 }));
});

test("demo settlement is a minimum three-transfer plan with UUID-order tie breaking", () => {
  // The demo allocates increasing member IDs to Aman, Riya, Karan and Neha.
  const { algorithm, simplified, transfers } = settleBalances({
    "01-Aman": 511666,
    "02-Riya": -128333,
    "03-Karan": -428333,
    "04-Neha": 45000,
  });
  assert.equal(algorithm, "exact");
  assert.equal(simplified, false);
  assert.deepEqual(transfers, [
    { from: "02-Riya", to: "01-Aman", amountPaise: 83333 },
    { from: "02-Riya", to: "04-Neha", amountPaise: 45000 },
    { from: "03-Karan", to: "01-Aman", amountPaise: 428333 },
  ]);
  assert.deepEqual(settleBalances({ Aman: 511666, Riya: -128333, Karan: -428333, Neha: 45000 }).transfers[0], {
    from: "Karan",
    to: "Aman",
    amountPaise: 383333,
  });
});

test("fully offset circular debt has no transfers", () => {
  const ledger = computeBalances([
    { amountPaise: 500, paidBy: "B", splits: { A: 500 } },
    { amountPaise: 500, paidBy: "C", splits: { B: 500 } },
    { amountPaise: 500, paidBy: "A", splits: { C: 500 } },
  ]);
  assert.deepEqual(settleBalances(ledger), { algorithm: "exact", simplified: false, transfers: [] });
});

function checkSettlement(balances: Record<string, number>, transfers: Transfer[]) {
  const outstanding = { ...balances };
  for (const { from, to, amountPaise } of transfers) {
    assert.ok(balances[from] < 0 && balances[to] > 0 && amountPaise > 0);
    outstanding[from] += amountPaise;
    outstanding[to] -= amountPaise;
  }
  assert.ok(Object.values(outstanding).every((amount) => amount === 0));
}

test("settlement cap reaches the simplified path and invalid balances are rejected", () => {
  const balances = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [String(i), i < 12 ? -5 : 5]));
  const result = settleBalances(balances);
  assert.equal(result.algorithm, "greedy");
  assert.equal(result.simplified, true);
  assert.ok(result.transfers.length <= 23);
  checkSettlement(balances, result.transfers);
  assert.throws(() => settleBalances({ A: 1 }));
  assert.throws(() => settleBalances({ A: -1.5, B: 1.5 }));
  assert.throws(() => settleBalances({ A: -Number.MAX_SAFE_INTEGER, B: -1, C: Number.MAX_SAFE_INTEGER, D: 1 }));
});

test("exact plans match brute force on random small balances including ties", () => {
  let seed = 20261207;
  const random = (max: number) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return (seed >>> 12) % max;
  };
  for (let sample = 0; sample < 100; sample++) {
    const balances: Record<string, number> = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 };
    for (let i = 0; i < 5; i++) {
      balances["ABC"[random(3)]] -= 1;
      balances["DEF"[random(3)]] += 1;
    }
    const remaining = { ...balances };
    const edges = [..."ABC"].flatMap((from) => [..."DEF"].map((to) => ({ from, to })));
    let best: Transfer[] | undefined;
    // Independent oracle: enumerate every integral allocation on every edge.
    function enumerate(i: number, plan: Transfer[]) {
      if (best && plan.length > best.length) return;
      if (i === edges.length) {
        if (Object.values(remaining).some((amount) => amount !== 0)) return;
        if (
          !best ||
          plan.length < best.length ||
          (plan.length === best.length && JSON.stringify(plan) < JSON.stringify(best))
        )
          best = plan;
        return;
      }
      const { from, to } = edges[i];
      const limit = Math.min(-remaining[from], remaining[to]);
      for (let amountPaise = 0; amountPaise <= limit; amountPaise++) {
        remaining[from] += amountPaise;
        remaining[to] -= amountPaise;
        enumerate(i + 1, amountPaise ? [...plan, { from, to, amountPaise }] : plan);
        remaining[from] -= amountPaise;
        remaining[to] += amountPaise;
      }
    }
    enumerate(0, []);
    const actual = settleBalances(balances);
    assert.equal(actual.algorithm, "exact");
    assert.deepEqual(actual.transfers, best, JSON.stringify(balances));
  }
});

test("recorded installments conserve net paise and reduce only their planned transfers", () => {
  for (let seed = 1; seed <= 150; seed++) {
    const nets = { a: -seed, b: -((seed * 13) % 101), c: seed + ((seed * 13) % 101) };
    const { transfers } = settleBalances(nets);
    const payments = transfers.flatMap((transfer, index) => {
      const first = (seed * 17 + index) % (transfer.amountPaise + 1);
      const second = (seed * 31 + index) % (transfer.amountPaise - first + 1);
      return [first, second].filter(Boolean).map((amountPaise) => ({ ...transfer, amountPaise }));
    });
    const result = settlementProgress(transfers, nets, payments);
    assert.equal(
      [...result.remainingNet.values()].reduce((sum, net) => sum + net, 0n),
      0n,
    );
    assert.equal(
      result.totalPaid,
      payments.reduce((sum, payment) => sum + BigInt(payment.amountPaise), 0n),
    );
    assert.equal(
      result.totalPlanned - result.totalPaid,
      result.progress.reduce((sum, transfer) => sum + transfer.remaining, 0n),
    );
    for (const [id, net] of Object.entries(nets)) {
      const out = payments
        .filter((payment) => payment.from === id)
        .reduce((sum, payment) => sum + payment.amountPaise, 0);
      const received = payments
        .filter((payment) => payment.to === id)
        .reduce((sum, payment) => sum + payment.amountPaise, 0);
      assert.equal(result.remainingNet.get(id), BigInt(net + out - received));
      assert.ok(Math.abs(Number(result.remainingNet.get(id))) <= Math.abs(net));
    }
    const full = settlementProgress(transfers, nets, transfers);
    assert.equal(full.totalPaid, full.totalPlanned);
    assert.ok([...full.remainingNet.values()].every((net) => net === 0n));
  }
});

test("UPI links keep integer paise exact and encode each field", () => {
  const details = { vpa: "  a.b_c-D@Bank2 ", name: "Riya & Neha + परिवार", trip: "Jaipur / Udaipur?" };
  assert.equal(
    upiPayLink({ ...details, amountPaise: 60000 }),
    "upi://pay?pa=a.b_c-D%40Bank2&pn=Riya%20%26%20Neha%20%2B%20%E0%A4%AA%E0%A4%B0%E0%A4%BF%E0%A4%B5%E0%A4%BE%E0%A4%B0" +
      "&am=600.00&cu=INR&tn=Jaipur%20%2F%20Udaipur%3F%20settlement",
  );
  for (const [paise, rupees] of [
    [1, "0.01"],
    [10n, "0.10"],
    [99, "0.99"],
    [100000001n, "1000000.01"],
    [Number.MAX_SAFE_INTEGER, "90071992547409.91"],
  ] as const) {
    assert.equal(new URL(upiPayLink({ ...details, amountPaise: paise })).searchParams.get("am"), rupees);
  }
});

test("UPI ID validation trims input and enforces the VPA syntax and limits", () => {
  for (const vpa of ["name@bank", "  A._-@B2\t", `${"a".repeat(256)}@${"b".repeat(63)}`, `aa@${"b".repeat(64)}`]) {
    assert.ok(isValidVpa(vpa), vpa);
  }
  for (const vpa of [
    "",
    "a@bank",
    "name@b",
    "name@2bank",
    "name@bad-bank",
    "a+b@bank",
    "a b@bank",
    "name@@bank",
    "नाम@bank",
    "name@bank\nextra",
    "upi://pay?pa=name@bank",
    `${"a".repeat(257)}@bank`,
    `name@${"b".repeat(65)}`,
    `${"a".repeat(256)}@${"b".repeat(64)}`,
  ]) {
    assert.equal(isValidVpa(vpa), false, vpa);
  }
});
