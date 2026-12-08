/** Map authenticated trip writes to their RPC arguments. */
import "server-only";
import { budgetRpc, paymentRpc, tripRpc, upiRpc, type Session } from "../server/supabase-admin";
import {
  FormError,
  parseBudgetForm,
  parseExpenseForm,
  parseLegMode,
  parseMemberRole,
  parsePaymentForm,
  parseStopForm,
  parseTripDates,
  parseUpiId,
  requireFormText,
} from "./trip-forms";
import { setSession } from "../server/trip-session";
import type { TripState } from "./trip-types";

type OperationPayloads = {
  leave: unknown;
  close: unknown;
  settings: unknown;
  role: { id: string };
  "mark-left": { id: string };
  "save-expense": { expense?: { id: string; version: number } };
  "record-payment": { from: string; to: string };
  "void-payment": { id: string };
  "set-upi": unknown;
  "set-budget": { clear?: boolean };
  "delete-expense": { id: string; version: number };
  "save-stop": { id?: string; version: number };
  "remove-stop": { id: string; version: number };
  reorder: { ids: string[]; version: number };
  leg: { from: string; to: string; version: number };
};

type OperationKind = keyof OperationPayloads;
export type TripOperation<K extends OperationKind = OperationKind> = {
  [Kind in K]: { kind: Kind } & OperationPayloads[Kind];
}[K];

const handlers: {
  [Kind in OperationKind]: (operation: TripOperation<Kind>, session: Session, form: FormData) => Promise<unknown>;
} = {
  async leave(_operation, session) {
    await tripRpc("leave_trip", session);
    await setSession(null);
  },
  close: (_operation, session) => tripRpc("close_trip", session),
  settings: (_operation, session, form) =>
    tripRpc("update_trip_settings", session, {
      name: requireFormText(form, "name"),
      ...parseTripDates(form),
    }),
  role: ({ id }, session, form) =>
    tripRpc("set_member_role", session, {
      member_id: id,
      role: parseMemberRole(form),
    }),
  "mark-left": ({ id }, session) => tripRpc("mark_left", session, { member_id: id }),
  async "save-expense"({ expense: existing }, session, form) {
    const expense = parseExpenseForm(form);
    const { trip } = await tripRpc<TripState>("get_trip_state", session);
    if (
      (trip.start_date && expense.expense_date < trip.start_date) ||
      (trip.end_date && expense.expense_date > trip.end_date)
    ) {
      throw new FormError("Choose an expense date within this trip.");
    }
    if (existing) {
      await tripRpc("edit_expense", session, {
        ...expense,
        expense_id: existing.id,
        expected_version: existing.version,
      });
    } else {
      await tripRpc("create_expense", session, { ...expense, request_id: requireFormText(form, "request_id") });
    }
  },
  "record-payment": ({ from, to }, session, form) =>
    paymentRpc("record_settlement_payment", session, {
      p_from_member_id: from,
      p_to_member_id: to,
      ...parsePaymentForm(form),
    }),
  "void-payment": ({ id }, session) => paymentRpc("void_settlement_payment", session, { p_payment_id: id }),
  "set-upi": (_operation, session, form) => upiRpc("set_member_upi", session, { p_upi_id: parseUpiId(form) }),
  "set-budget"({ clear }, session, form) {
    const { totalLimit, categoryLimits } = parseBudgetForm(form, clear);
    // Send JSON numbers without routing bigint limits through Number.
    const rawJSON = (JSON as JSON & { rawJSON: (text: string) => unknown }).rawJSON;
    return budgetRpc("set_trip_budget", session, {
      p_total_minor: totalLimit,
      p_category_minor: Object.fromEntries(categoryLimits.map(([category, amount]) => [category, rawJSON(amount)])),
    });
  },
  "delete-expense": ({ id, version }, session) =>
    tripRpc("delete_expense", session, {
      expense_id: id,
      expected_version: version,
    }),
  "save-stop": ({ id, version }, session, form) =>
    tripRpc(id ? "edit_stop" : "add_stop", session, {
      ...parseStopForm(form),
      expected_route_version: version,
      ...(id ? { stop_id: id } : {}),
    }),
  "remove-stop": ({ id, version }, session) =>
    tripRpc("remove_stop", session, {
      stop_id: id,
      expected_route_version: version,
    }),
  reorder: ({ ids, version }, session) =>
    tripRpc("reorder_stops", session, {
      ordered_stop_ids: ids,
      expected_route_version: version,
    }),
  leg: ({ from, to, version }, session, form) =>
    tripRpc("set_leg_mode", session, {
      from_stop_id: from,
      to_stop_id: to,
      mode: parseLegMode(form),
      expected_route_version: version,
    }),
};

/** Dispatch a client-supplied operation after the server action verifies the session. */
export function runTripOperation<K extends OperationKind>(
  operation: TripOperation<K>,
  session: Session,
  form: FormData,
) {
  if (typeof operation.kind !== "string" || !Object.hasOwn(handlers, operation.kind)) {
    throw new FormError("Unknown trip action.");
  }
  return handlers[operation.kind](operation, session, form);
}
