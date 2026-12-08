"use server";

/**
 * Server actions: the single write door for the app. Every mutation is a
 * form action that validates its input here, calls the Postgres RPC layer,
 * and returns a typed Outcome (never throws across the wire). Concurrency
 * conflicts come back as `{ conflict: true }`, which the client turns into a
 * refresh rather than an error.
 */

import { authenticatedState, budgetRpc, createMembership, joinMembership, paymentRpc, tripRpc, TripServiceError, upiRpc } from "../lib/supabase-admin";
import { assertSameOrigin, getSession, setSession } from "../lib/trip-session";
import { categories, legModes, paise, validDay, type TripState } from "../lib/trip-types";
import { parseBudgetAmount } from "../lib/budget";
import { isValidVpa } from "../lib/upi";

type Outcome = { ok: true } | { ok: false; message: string; conflict?: boolean; retryable?: boolean; expired?: boolean };

/** Route stops accepted at trip creation; the Route tab allows more later. */
const MAX_INITIAL_ROUTE_STOPS = 8;
/** Longest accepted stop or city name. */
const MAX_STOP_NAME_LENGTH = 80;

class FormError extends Error {}

const value = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

function required(form: FormData, key: string) {
  const result = value(form, key);
  if (!result) throw new FormError("Complete all required fields.");
  return result;
}

function dates(form: FormData) {
  const start_date = value(form, "start_date") || null;
  const end_date = value(form, "end_date") || null;
  if ((start_date && !validDay(start_date)) || (end_date && !validDay(end_date)) ||
    (start_date && end_date && start_date > end_date)) {
    throw new FormError("Enter valid dates with the end on or after the start.");
  }
  return { start_date, end_date };
}

function outcome(error: unknown): Outcome {
  if (error instanceof FormError) return { ok: false, message: error.message };
  if (error instanceof TripServiceError) {
    const conflict = error.code === "PT409" && /^(Route|Expense) version conflict$/.test(error.message);
    return {
      ok: false,
      message: conflict ? "Updated by someone else — refreshed" : error.message,
      conflict,
      retryable: error.retryable,
      expired: error.code === "PT401",
    };
  }
  return { ok: false, message: "The request could not be completed.", retryable: true };
}

export async function enterTrip(kind: "create" | "join", form: FormData): Promise<Outcome> {
  try {
    await assertSameOrigin();
    if (kind === "create") {
      const { start_date, end_date } = dates(form);
      if (!start_date || !end_date) throw new FormError("Start and end dates are required.");
      const origin = required(form, "origin");
      const destination = required(form, "destination");
      const via = form.getAll("via").flatMap((item) => typeof item === "string" && item.trim() ? [item.trim()] : []);
      if (via.length > MAX_INITIAL_ROUTE_STOPS || via.some((city) => city.length > MAX_STOP_NAME_LENGTH)) throw new FormError("Add up to 8 stops of at most 80 characters.");
      const session = await createMembership({
        name: required(form, "name"),
        origin, destination,
        start_date, end_date,
        base_currency: "INR",
        admin_name: required(form, "admin_name"),
      });
      if (via.length) {
        // Best effort: a multi-city route seeds the journey stops in order. The trip exists either way
        // and the Route tab can fix any stop that could not be saved.
        const names = [origin, ...via, destination];
        for (let index = 0; index < names.length; index += 1) {
          try {
            await tripRpc("add_stop", session, { name: names[index], position: index, expected_route_version: index + 1 });
          } catch {
            break;
          }
        }
      }
      await setSession(session);
    } else if (kind === "join") {
      const code = required(form, "join_code").toUpperCase();
      if (!/^[0-9A-F]{12}$/.test(code)) throw new FormError("Enter a 12-character trip code.");
      await setSession(await joinMembership(code, required(form, "display_name")));
    } else {
      throw new FormError("Unknown trip entry action.");
    }
    return { ok: true };
  } catch (error) {
    return outcome(error);
  }
}

function expenseArgs(form: FormData) {
  const amount_paise = paise(value(form, "amount"));
  const expense_date = value(form, "expense_date");
  const category = categories.find((item) => item === value(form, "category"));
  const split_mode = value(form, "split_mode");
  const participant_ids = form.getAll("participant_ids").map(String);
  if (amount_paise <= 0 || !validDay(expense_date) || !category || !participant_ids.length ||
    (split_mode !== "equal" && split_mode !== "exact")) {
    throw new FormError("Enter a positive amount, date, category and at least one participant.");
  }
  let exact_shares: Record<string, number> | null = null;
  if (split_mode === "exact") {
    exact_shares = Object.fromEntries(participant_ids.map((id) => [id, paise(value(form, `share-${id}`))]));
    const shares = Object.values(exact_shares);
    if (shares.some((share) => share < 0) || shares.reduce((sum, share) => sum + BigInt(share), 0n) !== BigInt(amount_paise)) {
      throw new FormError("Exact amounts must add up to the expense amount.");
    }
  }
  return {
    title: required(form, "title"),
    paid_by: required(form, "paid_by"),
    amount_paise, expense_date, category, split_mode, participant_ids, exact_shares,
    notes: value(form, "notes") || null,
    is_fixed: form.has("is_fixed"),
  };
}

function stopArgs(form: FormData) {
  function schedule(key: string) {
    const input = value(form, key);
    if (!input) return null;
    const date = new Date(`${input}Z`);
    if (!Number.isFinite(date.getTime())) throw new FormError("Enter a valid stop schedule.");
    return date.toISOString();
  }
  return {
    name: required(form, "name"),
    position: Number(value(form, "position")),
    planned_arrival: schedule("planned_arrival"),
    planned_departure: schedule("planned_departure"),
    stay_duration: value(form, "stay_duration") || null,
    notes: value(form, "notes") || null,
  };
}

type Operation =
  | { kind: "switch" | "leave" | "close" | "settings" }
  | { kind: "role"; id: string }
  | { kind: "mark-left"; id: string }
  | { kind: "save-expense"; expense?: { id: string; version: number } }
  | { kind: "record-payment"; from: string; to: string }
  | { kind: "void-payment"; id: string }
  | { kind: "set-upi" }
  | { kind: "set-budget"; clear?: boolean }
  | { kind: "delete-expense"; id: string; version: number }
  | { kind: "save-stop"; id?: string; version: number }
  | { kind: "remove-stop"; id: string; version: number }
  | { kind: "reorder"; ids: string[]; version: number }
  | { kind: "leg"; from: string; to: string; version: number };

export async function writeTrip(operation: Operation, form: FormData): Promise<Outcome> {
  try {
    await assertSameOrigin();
    if (operation.kind === "switch") {
      await setSession(null);
      return { ok: true };
    }
    const session = await getSession();
    if (!session) throw new TripServiceError("PT401", "Invalid trip session");
    const call = tripRpc;
    switch (operation.kind) {
      case "leave":
        await call("leave_trip", session);
        await setSession(null);
        break;
      case "close":
        await call("close_trip", session);
        break;
      case "settings":
        await call("update_trip_settings", session, { name: required(form, "name"), ...dates(form) });
        break;
      case "role": {
        const role = value(form, "role");
        if (role !== "admin" && role !== "member") throw new FormError("Select a valid role.");
        await call("set_member_role", session, { member_id: operation.id, role });
        break;
      }
      case "mark-left":
        await call("mark_left", session, { member_id: operation.id });
        break;
      case "save-expense": {
        const expense = expenseArgs(form);
        const { trip } = await call<TripState>("get_trip_state", session);
        if ((trip.start_date && expense.expense_date < trip.start_date) ||
          (trip.end_date && expense.expense_date > trip.end_date)) {
          throw new FormError("Choose an expense date within this trip.");
        }
        if (operation.expense) {
          await call("edit_expense", session, {
            ...expense, expense_id: operation.expense.id, expected_version: operation.expense.version,
          });
        } else {
          await call("create_expense", session, { ...expense, request_id: required(form, "request_id") });
        }
        break;
      }
      case "record-payment": {
        const amount = paise(value(form, "amount"));
        if (amount <= 0) throw new FormError("Enter a positive amount with up to two decimal places.");
        await paymentRpc("record_settlement_payment", session, {
          p_from_member_id: operation.from, p_to_member_id: operation.to,
          p_amount_minor: amount, p_request_id: required(form, "request_id"),
        });
        break;
      }
      case "set-budget": {
        const limit = (key: string) => {
          const amount = value(form, key);
          if (!amount || operation.clear) return null;
          const parsed = parseBudgetAmount(amount);
          if (!parsed) throw new FormError("Enter positive budget amounts with up to two decimal places.");
          return parsed;
        };
        // Send JSON numbers without routing bigint limits through Number.
        const rawJSON = (JSON as JSON & { rawJSON: (text: string) => unknown }).rawJSON;
        const limits = categories.flatMap((category) => {
          const amount = limit(category);
          return amount ? [[category, rawJSON(amount)]] : [];
        });
        await budgetRpc("set_trip_budget", session, {
          p_total_minor: limit("total"), p_category_minor: Object.fromEntries(limits),
        });
        break;
      }
      case "set-upi": {
        const vpa = value(form, "upi_id");
        if (vpa && !isValidVpa(vpa)) throw new FormError("Enter a valid UPI ID, such as name@bank.");
        await upiRpc("set_member_upi", session, { p_upi_id: vpa || null });
        break;
      }
      case "void-payment":
        await paymentRpc("void_settlement_payment", session, { p_payment_id: operation.id });
        break;
      case "delete-expense":
        await call("delete_expense", session, { expense_id: operation.id, expected_version: operation.version });
        break;
      case "save-stop":
        await call(operation.id ? "edit_stop" : "add_stop", session, {
          ...stopArgs(form), expected_route_version: operation.version, ...(operation.id ? { stop_id: operation.id } : {}),
        });
        break;
      case "remove-stop":
        await call("remove_stop", session, { stop_id: operation.id, expected_route_version: operation.version });
        break;
      case "reorder":
        await call("reorder_stops", session, { ordered_stop_ids: operation.ids, expected_route_version: operation.version });
        break;
      case "leg": {
        const mode = legModes.find((item) => item === value(form, "mode"));
        if (!mode) throw new FormError("Select a valid travel mode.");
        await call("set_leg_mode", session, {
          from_stop_id: operation.from, to_stop_id: operation.to, mode, expected_route_version: operation.version,
        });
        break;
      }
      default:
        throw new FormError("Unknown trip action.");
    }
    return { ok: true };
  } catch (error) {
    if (error instanceof TripServiceError && error.code === "PT401") await setSession(null);
    return outcome(error);
  }
}

export async function suggestParticipants(expense_date: string): Promise<{ ids: string[] } | { message: string }> {
  try {
    await assertSameOrigin();
    if (!validDay(expense_date)) throw new FormError("Choose an expense date.");
    const session = await getSession();
    if (!session) throw new TripServiceError("PT401", "Invalid trip session");
    return { ids: await tripRpc<string[]>("suggest_participants", session, { expense_date }) };
  } catch (error) {
    const result = outcome(error);
    return { message: result.ok ? "Could not load participants." : result.message };
  }
}

export async function resetInvalidSession(): Promise<"/" | "/trip"> {
  await assertSameOrigin();
  const session = await getSession();
  if (session) {
    try {
      await authenticatedState(session);
      return "/trip";
    } catch (error) {
      if (!(error instanceof TripServiceError) || error.code !== "PT401") throw error;
    }
  }
  await setSession(null);
  return "/";
}
