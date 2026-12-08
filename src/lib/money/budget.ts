/**
 * Trip budget tracking: a total budget plus optional per-category caps, all
 * stored as minor-unit strings so Postgres bigint precision is preserved end
 * to end. The UI warns as spending approaches and crosses each cap.
 */

import { categories, money, validDay, type Expense } from "../trip/trip-types";

type Category = Expense["category"];
export type TripBudget = { total_minor: string | null; category_minor: Partial<Record<Category, string>> };
const maxMinor = 9_223_372_036_854_775_807n;

/**
 * Parse a typed budget amount into a minor-unit string, or null when the
 * input is not a plain positive amount. Bounded by Postgres bigint range.
 */
export function parseBudgetAmount(value: string) {
  const match = /^(\d{1,17})(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return null;
  const minor = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  return minor > 0n && minor <= maxMinor ? minor.toString() : null;
}

export function budgetDecimal(value: string | null | undefined) {
  const minor = BigInt(value ?? 0);
  return minor ? `${minor / 100n}.${String(minor % 100n).padStart(2, "0")}` : "";
}

export function budgetMoney(minor: bigint, currency: string) {
  return currency === "INR" ? money(minor) : `${currency} ${money(minor).slice(1)}`;
}

export function budgetStatus(spent: bigint, limit: bigint | null) {
  const state = limit === null ? "none" : spent > limit ? "over" : spent * 5n >= limit * 4n ? "near" : "ok";
  return {
    state,
    spent,
    limit,
    basisPoints: limit === null ? 0n : (spent * 10_000n) / limit,
    remaining: limit !== null && spent < limit ? limit - spent : 0n,
    over: limit !== null && spent > limit ? spent - limit : 0n,
  } as const;
}

export function budgetSpend(expenses: readonly Pick<Expense, "category" | "amount_minor">[]) {
  const byCategory = new Map<Category, bigint>();
  let total = 0n;
  for (const expense of expenses) {
    const amount = BigInt(expense.amount_minor);
    total += amount;
    byCategory.set(expense.category, (byCategory.get(expense.category) ?? 0n) + amount);
  }
  return { total, byCategory };
}

export function budgetProgress(budget: TripBudget, spend: ReturnType<typeof budgetSpend>) {
  return {
    total: budgetStatus(spend.total, budget.total_minor === null ? null : BigInt(budget.total_minor)),
    categories: categories.flatMap((category) => {
      const limit = budget.category_minor[category];
      return limit ? [{ category, ...budgetStatus(spend.byCategory.get(category) ?? 0n, BigInt(limit)) }] : [];
    }),
  };
}

export function projectedBudgetWarning(
  budget: TripBudget,
  expenses: Parameters<typeof budgetSpend>[0],
  category: Category,
  amount: number,
) {
  if (amount <= 0) return null;
  const spend = budgetSpend(expenses);
  const added = BigInt(amount);
  const total = budgetStatus(spend.total + added, budget.total_minor === null ? null : BigInt(budget.total_minor));
  const limit = budget.category_minor[category];
  const group = budgetStatus((spend.byCategory.get(category) ?? 0n) + added, limit ? BigInt(limit) : null);
  if (total.state === "over") return { state: "over", over: total.over } as const;
  if (group.state === "over") return { state: "over", over: group.over, category } as const;
  if (total.state === "near" || group.state === "near") return { state: "near" } as const;
  return null;
}

export function budgetPace(remaining: bigint, today: string, start: string | null, end: string | null) {
  if (!start || !end || !validDay(today) || !validDay(start) || !validDay(end) || today < start || today > end)
    return null;
  // Trip-local dates are supplied by the caller. Use UTC midnights for calendar arithmetic across DST.
  const days = (BigInt(Date.parse(end)) - BigInt(Date.parse(today))) / 86_400_000n + 1n;
  return { days, perDay: remaining / days };
}
