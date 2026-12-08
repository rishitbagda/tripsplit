/**
 * Shareable end-of-trip recap: a read-only, token-linked summary page with the
 * route, totals, biggest spender and top category. Built from the frozen
 * close-of-trip snapshot, never from live trip data.
 */

type Highlight = { name: string; paise: number };

export type TripRecap = {
  name: string;
  route: string[];
  start_date: string | null;
  end_date: string | null;
  base_currency: string;
  total_paise: number;
  expense_count: number;
  travellers: string[];
  biggest_spender: Highlight | null;
  costliest_day: Highlight | null;
  top_category: Highlight | null;
  settlement_plan: { from: string; to: string; paise: number }[];
  /** Absent when the database has not been migrated yet. */
  expenses?: {
    date: string;
    title: string;
    category: string;
    paid_by: string;
    amount_paise: number;
    split_mode: "equal" | "exact" | null;
    split: { name: string; paise: number }[];
  }[];
};

// Reference for the database projection, which applies the same ranking before
// dropping member IDs and any spending totals that aren't part of the recap.
export function topRecapHighlight<T extends Highlight & { id?: string }>(entries: readonly T[]): T | null {
  const compare = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));
  return entries.reduce<T | null>((best, entry) => {
    if (entry.paise <= 0) return best;
    if (!best || entry.paise > best.paise) return entry;
    if (entry.paise < best.paise) return best;
    const byName = compare(entry.name, best.name);
    return byName < 0 || (byName === 0 && compare(entry.id ?? "", best.id ?? "") < 0) ? entry : best;
  }, null);
}

/** Whole-percent share of one category in the total, rounded half-up. Exact bigint math. */
export function categorySharePercent(paise: number, totalPaise: number): bigint {
  if (totalPaise === 0) return 0n;
  const total = BigInt(totalPaise);
  return (BigInt(paise) * 100n + total / 2n) / total;
}
