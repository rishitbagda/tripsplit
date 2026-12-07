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

/** Produces transfers from member balances in paise. Reserved for stage 2. */
export function settleBalances(balances: Record<string, number>): Transfer[] {
  throw new Error("settlement algorithm lands in stage 2");
}
