/**
 * Shared trip domain types and small display helpers: members, stops, legs,
 * expenses and the whole-trip state tree the server components pass down.
 * Money display goes through the exact paise formatting in src/lib/money/money.ts.
 */

import { parseAmount } from "../money/money";

export const categories = ["stay", "food", "transport", "activities", "shopping", "other"] as const;
export const legModes = ["car", "bus", "train", "flight", "bike", "walk"] as const;
export type Role = "admin" | "member";

export type Member = {
  id: string;
  name: string;
  role: Role;
  joined_date: string;
  left_date: string | null;
  left_at: string | null;
};

export type Expense = {
  id: string;
  version: number;
  title: string;
  amount_minor: number;
  category: (typeof categories)[number];
  expense_date: string;
  paid_by_member_id: string;
  notes: string | null;
  split_mode: "equal" | "exact" | null;
  is_fixed: boolean;
  splits: { member_id: string; share_minor: number; included_by_override: boolean }[];
};

export type Stop = {
  id: string;
  name: string;
  position: number;
  planned_arrival: string | null;
  planned_departure: string | null;
  stay_duration: string | null;
  notes: string | null;
};

export type Leg = {
  from_stop_id: string;
  to_stop_id: string;
  mode: (typeof legModes)[number];
};

export type SettlementPayment = {
  id: string;
  from_member_id: string;
  to_member_id: string;
  amount_minor: number;
  recorded_by_member_id: string;
  created_at: string;
  voided_at: string | null;
  voided_by_member_id: string | null;
};

export type Analysis = {
  total_paise: number;
  by_category: Record<string, number>;
  by_day: Record<string, number>;
  per_person: { member_id: string; name: string; paid_paise: number; consumed_paise: number; net_paise: number }[];
  settlement: { simplified: boolean; transfers: { from: string; to: string; amountPaise: number }[] };
};

export type TripState = {
  budget?: import("../money/budget").TripBudget | null;
  trip: {
    id: string;
    name: string;
    origin: string | null;
    destination: string | null;
    start_date: string | null;
    end_date: string | null;
    time_zone: string;
    base_currency: string;
    join_code: string;
    status: "open" | "closed";
    route_version: number;
    close_analysis: Analysis | null;
  };
  members: Member[];
  expenses: Expense[];
  stops: Stop[];
  legs: Leg[];
  net_balances: Record<string, number>;
};

export function paise(text: string) {
  const value = text.trim();
  if (value.length > 40) return -1;
  if (/^0+(?:\.0{1,2})?$/.test(value)) return 0;
  try {
    return parseAmount(value);
  } catch {
    // Use the invalid amount sentinel for callers that validate form fields.
    return -1;
  }
}

const grouping = new Intl.NumberFormat("en-IN");

export function money(value: number | bigint) {
  const amount = BigInt(value);
  const absolute = amount < 0n ? -amount : amount;
  return `${amount < 0n ? "−" : ""}₹${grouping.format(absolute / 100n)}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function decimal(value: number) {
  const amount = BigInt(value);
  return `${amount / 100n}.${String(amount % 100n).padStart(2, "0")}`;
}

const dateDisplay = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
export const dayLabel = (date: string) => dateDisplay.format(new Date(`${date}T00:00:00Z`));

export const dateInZone = (timeZone: string, date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone }).format(date);

export const validDay = (date: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  date >= "0001-01-01" &&
  Number.isFinite(Date.parse(date)) &&
  new Date(date).toISOString().slice(0, 10) === date;
