"use server";

/**
 * Server actions: the single write door for the app. Every mutation is a
 * form action that validates its input here, calls the Postgres RPC layer,
 * and returns a typed Outcome (never throws across the wire). Concurrency
 * conflicts come back as `{ conflict: true }`, which the client turns into a
 * refresh rather than an error.
 */

import { authenticatedState, createMembership, joinMembership, tripRpc, TripServiceError } from "../lib/supabase-admin";
import { assertSameOrigin, getSession, setSession } from "../lib/trip-session";
import { FormError, parseTripDates, requireFormText } from "../lib/trip-forms";
import { runTripOperation, type TripOperation } from "../lib/trip-operations";
import { validDay } from "../lib/trip-types";

type Failure = { ok: false; message: string; conflict?: boolean; retryable?: boolean; expired?: boolean };
type Outcome = { ok: true } | Failure;

/** Route stops accepted at trip creation; the Route tab allows more later. */
const MAX_INITIAL_ROUTE_STOPS = 8;
/** Longest accepted stop or city name. */
const MAX_STOP_NAME_LENGTH = 80;

function outcome(error: unknown): Failure {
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
      const { start_date, end_date } = parseTripDates(form);
      if (!start_date || !end_date) throw new FormError("Start and end dates are required.");
      const origin = requireFormText(form, "origin");
      const destination = requireFormText(form, "destination");
      const via = form.getAll("via").flatMap((item) => typeof item === "string" && item.trim() ? [item.trim()] : []);
      if (via.length > MAX_INITIAL_ROUTE_STOPS || via.some((city) => city.length > MAX_STOP_NAME_LENGTH)) throw new FormError("Add up to 8 stops of at most 80 characters.");
      const session = await createMembership({
        name: requireFormText(form, "name"),
        origin, destination,
        start_date, end_date,
        base_currency: "INR",
        admin_name: requireFormText(form, "admin_name"),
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
      const code = requireFormText(form, "join_code").toUpperCase();
      if (!/^[0-9A-F]{12}$/.test(code)) throw new FormError("Enter a 12-character trip code.");
      await setSession(await joinMembership(code, requireFormText(form, "display_name")));
    } else {
      throw new FormError("Unknown trip entry action.");
    }
    return { ok: true };
  } catch (error) {
    return outcome(error);
  }
}

export async function writeTrip(operation: TripOperation | { kind: "switch" }, form: FormData): Promise<Outcome> {
  try {
    await assertSameOrigin();
    if (operation.kind === "switch") {
      await setSession(null);
      return { ok: true };
    }
    const session = await getSession();
    if (!session) throw new TripServiceError("PT401", "Invalid trip session");
    await runTripOperation(operation, session, form);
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
    return { message: outcome(error).message };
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
