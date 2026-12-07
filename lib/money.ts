export type Expense = {
  amountPaise: number;
  paidBy: string;
  splits: Record<string, number>;
};

export type Transfer = {
  from: string;
  to: string;
  amountPaise: number;
};

const maxPaise = BigInt(Number.MAX_SAFE_INTEGER);

function checkedPaise(paise: bigint): bigint {
  if (paise > maxPaise || paise < -maxPaise) {
    throw new RangeError("Paise total exceeds the safe integer range");
  }
  return paise;
}

function positivePaise(paise: number): bigint {
  if (!Number.isSafeInteger(paise) || paise <= 0) {
    throw new RangeError("Amount must be a positive safe integer in paise");
  }
  return BigInt(paise);
}

export function parseAmount(input: string): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(input) || /\s/.test(input)) {
    throw new Error("Amount must be a decimal with at most two fractional digits");
  }
  const [whole, fraction = ""] = input.split(".");
  const paise = checkedPaise(BigInt(whole + fraction.padEnd(2, "0")));
  if (paise === 0n) {
    throw new RangeError("Amount must be positive");
  }
  return Number(paise);
}

export function formatAmount(paise: number): string {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError("Amount must be a safe integer in paise");
  }
  const signed = BigInt(paise);
  const absolute = signed < 0n ? -signed : signed;
  const whole = (absolute / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (absolute % 100n).toString().padStart(2, "0");
  return `${signed < 0n ? "-" : ""}${whole}.${fraction}`;
}

export function splitEqual(amountPaise: number, memberIds: string[]): Record<string, number> {
  const amount = positivePaise(amountPaise);
  if (memberIds.length === 0 || new Set(memberIds).size !== memberIds.length) {
    throw new Error("Equal split requires a nonempty list of distinct members");
  }

  const count = BigInt(memberIds.length);
  const share = amount / count;
  const remainder = Number(amount % count);
  return Object.fromEntries(
    [...memberIds].sort().map((id, index) => [id, Number(share + (index < remainder ? 1n : 0n))]),
  );
}

export function splitExact(amountPaise: number, shares: Record<string, number>): Record<string, number> {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 0) {
    throw new RangeError("Amount must be a nonnegative safe integer in paise");
  }
  const entries = Object.entries(shares);
  if (entries.length === 0) {
    throw new Error("Exact split requires at least one share");
  }

  let total = 0n;
  for (const [, share] of entries) {
    if (!Number.isSafeInteger(share) || share < 0) {
      throw new RangeError("Each share must be a nonnegative safe integer in paise");
    }
    total = checkedPaise(total + BigInt(share));
  }
  if (total !== BigInt(amountPaise)) {
    throw new Error("Shares must sum to the expense amount");
  }
  return Object.fromEntries(entries);
}

export function computeBalances(expenses: Expense[]): Record<string, number> {
  const balances = new Map<string, bigint>();
  let totalPaid = 0n;
  let totalShared = 0n;

  for (const { amountPaise, paidBy, splits } of expenses) {
    const amount = positivePaise(amountPaise);
    const shares = splitExact(amountPaise, splits);
    totalPaid = checkedPaise(totalPaid + amount);
    balances.set(paidBy, checkedPaise((balances.get(paidBy) ?? 0n) + amount));
    for (const [member, share] of Object.entries(shares)) {
      const paise = BigInt(share);
      totalShared = checkedPaise(totalShared + paise);
      balances.set(member, checkedPaise((balances.get(member) ?? 0n) - paise));
    }
  }

  let netTotal = 0n;
  for (const net of balances.values()) {
    netTotal = checkedPaise(netTotal + net);
  }
  if (netTotal !== 0n) {
    throw new Error("Member balances must sum to zero");
  }
  return Object.fromEntries(Array.from(balances, ([id, net]) => [id, Number(net)]));
}

// Settlement policy PENDING final decision.
export type Settlement = {
  algorithm: "exact" | "greedy";
  simplified: boolean;
  transfers: Transfer[];
};

const compareId = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);
const compareTransfer = (a: Transfer, b: Transfer) =>
  compareId(a.from, b.from) || compareId(a.to, b.to) || a.amountPaise - b.amountPaise;

function comparePlans(a: Transfer[], b: Transfer[]): number {
  for (let i = 0; i < a.length; i++) {
    const comparison = compareTransfer(a[i], b[i]);
    if (comparison) return comparison;
  }
  return 0;
}

export function settleBalances(balances: Record<string, number>): Settlement {
  const deadline = performance.now() + 2000;
  const entries = Object.entries(balances).sort(([a], [b]) => compareId(a, b));
  let credit = 0n;
  let debt = 0n;
  for (const [, amount] of entries) {
    if (!Number.isSafeInteger(amount)) throw new RangeError("Invalid paise balance");
    if (amount > 0) credit = checkedPaise(credit + BigInt(amount));
    if (amount < 0) debt = checkedPaise(debt - BigInt(amount));
  }
  if (credit !== debt) throw new Error("Member balances must sum to zero");

  const active = entries.filter(([, amount]) => amount !== 0);
  const ids = active.map(([id]) => id);
  const amounts = active.map(([, amount]) => amount);
  const n = ids.length;

  function greedy(): Settlement {
    const remaining = [...amounts];
    const transfers: Transfer[] = [];
    while (true) {
      let payer = -1;
      let payee = -1;
      for (let i = 0; i < n; i++) {
        if (remaining[i] < (remaining[payer] ?? 0)) payer = i;
        if (remaining[i] > (remaining[payee] ?? 0)) payee = i;
      }
      if (payer < 0) break;
      const amountPaise = Math.min(-remaining[payer], remaining[payee]);
      remaining[payer] += amountPaise;
      remaining[payee] -= amountPaise;
      transfers.push({ from: ids[payer], to: ids[payee], amountPaise });
    }
    return { algorithm: "greedy", simplified: true, transfers };
  }

  if (n > 22 || performance.now() >= deadline) return greedy();

  // Order a subset one member at a time. Each zero-sum prefix boundary
  // completes one group, so maximizing boundaries gives the optimal partition.
  const limit = 1 << n;
  const sums = new BigInt64Array(limit);
  const integerAmounts = amounts.map(BigInt);
  const partitions = new Uint8Array(limit);
  for (let mask = 1; mask < limit; mask++) {
    if ((mask & 255) === 0 && performance.now() >= deadline) return greedy();
    const first = mask & -mask;
    sums[mask] = sums[mask ^ first] + integerAmounts[31 - Math.clz32(first)];
    let best = 0;
    for (let bits = mask; bits; bits &= bits - 1) {
      best = Math.max(best, partitions[mask ^ (bits & -bits)]);
    }
    partitions[mask] = best + Number(sums[mask] === 0n);
  }

  // Every minimum plan is a forest: a cycle permits eliminating an edge.
  // Removing a leaf fixes its transfer to the smaller outstanding magnitude.
  // Enumerate opposite-sign pairs and compare whole sorted plans.
  const timedOut = Symbol("settlement deadline");
  const memo = new Map<string, Transfer[] | null>();
  function reconstruct(remaining: number[], slots: number): Transfer[] | null {
    if (performance.now() >= deadline) throw timedOut;
    const payers: number[] = [];
    const payees: number[] = [];
    remaining.forEach((value, index) => {
      if (value < 0) payers.push(index);
      if (value > 0) payees.push(index);
    });
    if (!payers.length) return slots === 0 ? [] : null;
    if (slots < Math.max(payers.length, payees.length) ||
        slots >= payers.length + payees.length) return null;

    const key = `${slots}:${remaining.join(",")}`;
    if (memo.has(key)) return memo.get(key)!;
    let best: Transfer[] | null = null;
    for (const payer of payers) {
      for (const payee of payees) {
        const amountPaise = Math.min(-remaining[payer], remaining[payee]);
        const next = remaining.slice();
        next[payer] += amountPaise;
        next[payee] -= amountPaise;
        const tail = reconstruct(next, slots - 1);
        if (!tail) continue;
        const candidate = [...tail, { from: ids[payer], to: ids[payee], amountPaise }]
          .sort(compareTransfer);
        if (!best || comparePlans(candidate, best) < 0) best = candidate;
      }
    }
    memo.set(key, best);
    return best;
  }

  try {
    const transfers = reconstruct(amounts, n - partitions[limit - 1]);
    if (performance.now() >= deadline) return greedy();
    if (!transfers) throw new Error("Could not reconstruct an optimal settlement");
    return { algorithm: "exact", simplified: false, transfers };
  } catch (error) {
    if (error !== timedOut) throw error;
    return greedy();
  }
}

/** Apply recorded, non-voided payments to the frozen settlement plan and balances. */
export function settlementProgress(
  transfers: readonly Transfer[],
  netBalances: Readonly<Record<string, number>>,
  payments: readonly Transfer[],
) {
  const remainingNet = new Map(Object.entries(netBalances).map(([id, net]) => [id, BigInt(net)]));
  const paidByPair = new Map<string, bigint>();
  const pairKey = (from: string, to: string) => JSON.stringify([from, to]);
  for (const { from, to, amountPaise } of payments) {
    const amount = BigInt(amountPaise);
    const pair = pairKey(from, to);
    paidByPair.set(pair, (paidByPair.get(pair) ?? 0n) + amount);
    remainingNet.set(from, remainingNet.get(from)! + amount);
    remainingNet.set(to, remainingNet.get(to)! - amount);
  }

  let totalPlanned = 0n;
  let totalPaid = 0n;
  const progress = transfers.map(({ from, to, amountPaise }) => {
    const planned = BigInt(amountPaise);
    const pair = pairKey(from, to);
    const recorded = paidByPair.get(pair) ?? 0n;
    const paid = recorded < planned ? recorded : planned;
    paidByPair.set(pair, recorded - paid);
    totalPlanned += planned;
    totalPaid += paid;
    return { paid, remaining: planned - paid };
  });
  return { progress, remainingNet, totalPlanned, totalPaid };
}
