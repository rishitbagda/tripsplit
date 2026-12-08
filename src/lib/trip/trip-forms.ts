/** Parse trip form fields before sending validated values to Postgres. */
import { parseBudgetAmount } from "../money/budget";
import { categories, legModes, paise, validDay } from "./trip-types";
import { isValidVpa } from "../money/upi";

export class FormError extends Error {}

export const readFormText = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

export function requireFormText(form: FormData, key: string) {
  const result = readFormText(form, key);
  if (!result) throw new FormError("Complete all required fields.");
  return result;
}

export function parseTripDates(form: FormData) {
  const start_date = readFormText(form, "start_date") || null;
  const end_date = readFormText(form, "end_date") || null;
  if (
    (start_date && !validDay(start_date)) ||
    (end_date && !validDay(end_date)) ||
    (start_date && end_date && start_date > end_date)
  ) {
    throw new FormError("Enter valid dates with the end on or after the start.");
  }
  return { start_date, end_date };
}

export function parseExpenseForm(form: FormData) {
  const amount_paise = paise(readFormText(form, "amount"));
  const expense_date = readFormText(form, "expense_date");
  const categoryInput = readFormText(form, "category");
  const category = categories.find((item) => item === categoryInput);
  const split_mode = readFormText(form, "split_mode");
  const participant_ids = form.getAll("participant_ids").map(String);
  if (
    amount_paise <= 0 ||
    !validDay(expense_date) ||
    !category ||
    !participant_ids.length ||
    (split_mode !== "equal" && split_mode !== "exact")
  ) {
    throw new FormError("Enter a positive amount, date, category and at least one participant.");
  }
  let exact_shares: Record<string, number> | null = null;
  if (split_mode === "exact") {
    exact_shares = Object.fromEntries(participant_ids.map((id) => [id, paise(readFormText(form, `share-${id}`))]));
    const shares = Object.values(exact_shares);
    if (
      shares.some((share) => share < 0) ||
      shares.reduce((sum, share) => sum + BigInt(share), 0n) !== BigInt(amount_paise)
    ) {
      throw new FormError("Exact amounts must add up to the expense amount.");
    }
  }
  return {
    title: requireFormText(form, "title"),
    paid_by: requireFormText(form, "paid_by"),
    amount_paise,
    expense_date,
    category,
    split_mode,
    participant_ids,
    exact_shares,
    notes: readFormText(form, "notes") || null,
    is_fixed: form.has("is_fixed"),
  };
}

export function parseStopForm(form: FormData) {
  function schedule(key: string) {
    const input = readFormText(form, key);
    if (!input) return null;
    const date = new Date(`${input}Z`);
    if (!Number.isFinite(date.getTime())) throw new FormError("Enter a valid stop schedule.");
    return date.toISOString();
  }
  const name = requireFormText(form, "name");
  const positionText = readFormText(form, "position");
  const position = Number(positionText);
  if (!/^\d+$/.test(positionText) || !Number.isSafeInteger(position)) {
    throw new FormError("Enter a nonnegative integer stop position.");
  }
  return {
    name,
    position,
    planned_arrival: schedule("planned_arrival"),
    planned_departure: schedule("planned_departure"),
    stay_duration: readFormText(form, "stay_duration") || null,
    notes: readFormText(form, "notes") || null,
  };
}

export function parsePaymentForm(form: FormData) {
  const amount = paise(readFormText(form, "amount"));
  if (amount <= 0) throw new FormError("Enter a positive amount with up to two decimal places.");
  return { p_amount_minor: amount, p_request_id: requireFormText(form, "request_id") };
}

export function parseBudgetForm(form: FormData, clear?: boolean) {
  function parseLimit(key: string) {
    const amount = readFormText(form, key);
    if (!amount || clear) return null;
    const parsed = parseBudgetAmount(amount);
    if (!parsed) throw new FormError("Enter positive budget amounts with up to two decimal places.");
    return parsed;
  }

  const categoryLimits = categories.flatMap((category) => {
    const amount = parseLimit(category);
    return amount ? [[category, amount] as const] : [];
  });
  return { totalLimit: parseLimit("total"), categoryLimits };
}

export function parseMemberRole(form: FormData) {
  const role = readFormText(form, "role");
  if (role !== "admin" && role !== "member") throw new FormError("Select a valid role.");
  return role;
}

export function parseUpiId(form: FormData) {
  const vpa = readFormText(form, "upi_id");
  if (vpa && !isValidVpa(vpa)) throw new FormError("Enter a valid UPI ID, such as name@bank.");
  return vpa || null;
}

export function parseLegMode(form: FormData) {
  const mode = legModes.find((item) => item === readFormText(form, "mode"));
  if (!mode) throw new FormError("Select a valid travel mode.");
  return mode;
}

export function parseRecapShareOperation(operation: unknown) {
  switch (operation) {
    case "enable":
      return "enable_recap_share";
    case "disable":
      return "disable_recap_share";
    default:
      throw new FormError("Unknown recap share action.");
  }
}
