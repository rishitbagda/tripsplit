/**
 * Server-only Supabase access. Every trip mutation goes through Postgres RPCs
 * under the service role (never exposed to the browser), with optimistic
 * concurrency on route and expense edits: a stale write is rejected with a
 * conflict the UI turns into a refresh, so two people editing at once cannot
 * lose each other's changes.
 */

import "server-only";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { TripRecap } from "../trip/recap";
import type { TripState } from "../trip/trip-types";

export type Session = { trip_id: string; session_token: string; member_id: string };
type IssuedToken = { session_token: string };

function adminClient() {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error("Trip service is not configured.");
  return createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
  });
}

export class TripServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

function serviceError(error: { code: string; message: string }, status: number) {
  const retryable = status === 0 || status >= 500;
  const message = /^PT40[01349]$/.test(error.code) ? error.message : "The trip service could not complete the request.";
  return new TripServiceError(error.code, message, retryable);
}

async function memberForToken(tripId: string, token: string) {
  const digest = createHash("sha256").update(token).digest("hex");
  const { data, error, status } = await adminClient()
    .from("members")
    .select("id")
    .eq("trip_id", tripId)
    .eq("token_digest", digest)
    .maybeSingle();
  if (error) throw serviceError(error, status);
  return data?.id as string | undefined;
}

type TripRpc =
  | "update_trip_settings"
  | "close_trip"
  | "leave_trip"
  | "mark_left"
  | "set_member_role"
  | "create_expense"
  | "edit_expense"
  | "delete_expense"
  | "add_stop"
  | "edit_stop"
  | "remove_stop"
  | "reorder_stops"
  | "set_leg_mode"
  | "suggest_participants"
  | "get_trip_state";

type PaymentRpc = "record_settlement_payment" | "void_settlement_payment" | "list_settlement_payments";

type BudgetRpc = "get_trip_budget" | "set_trip_budget";
type UpiRpc = "set_member_upi" | "list_member_upi";

type RecapShareRpc = "get_recap_share" | "enable_recap_share" | "disable_recap_share";

async function rpc<T>(
  name: RecapShareRpc | "get_recap_by_token" | TripRpc | PaymentRpc | UpiRpc | BudgetRpc | "create_trip" | "join_trip",
  args: Record<string, unknown>,
) {
  const { data, error, status } = await adminClient().rpc(name, args);
  if (error) throw serviceError(error, status);
  return data as T;
}

/** Call a trip-domain RPC as this session's member. */
export function tripRpc<T = unknown>(name: TripRpc, session: Session, args: Record<string, unknown> = {}) {
  return rpc<T>(name, { ...args, trip_id: session.trip_id, session_token: session.session_token });
}

/** Call a payment-domain RPC as this session's member. */
export function paymentRpc<T = unknown>(name: PaymentRpc, session: Session, args: Record<string, unknown> = {}) {
  return rpc<T>(name, { ...args, p_trip_id: session.trip_id, p_session_token: session.session_token });
}

/** Call a budget-domain RPC as this session's member. */
export function budgetRpc<T = unknown>(name: BudgetRpc, session: Session, args: Record<string, unknown> = {}) {
  return rpc<T>(name, { ...args, p_trip_id: session.trip_id, p_session_token: session.session_token });
}

/** Call a UPI-domain RPC as this session's member. */
export function upiRpc<T = unknown>(name: UpiRpc, session: Session, args: Record<string, unknown> = {}) {
  return rpc<T>(name, { ...args, p_trip_id: session.trip_id, p_session_token: session.session_token });
}

/** Create a trip with its founding member and return their new session. */
export async function createMembership(fields: {
  name: string;
  origin: string;
  destination: string;
  start_date: string;
  end_date: string;
  base_currency: string;
  admin_name: string;
}): Promise<Session> {
  const issued = await rpc<IssuedToken & { trip_id: string }>("create_trip", fields);
  const member_id = await memberForToken(issued.trip_id, issued.session_token);
  if (!member_id) throw new Error("The new trip membership could not be verified.");
  return { trip_id: issued.trip_id, session_token: issued.session_token, member_id };
}

/** Join an existing trip by code and return the new member's session. */
export async function joinMembership(join_code: string, display_name: string): Promise<Session> {
  // The join RPC returns the member and its token. Resolve the immutable invite code to the trip first.
  const { data, error, status } = await adminClient()
    .from("trips")
    .select("id")
    .eq("join_code", join_code)
    .maybeSingle();
  if (error) throw serviceError(error, status);
  if (!data) throw new TripServiceError("PT404", "Trip not found");
  const args = { join_code, display_name };
  type Joined = IssuedToken & { member_id: string };
  let issued: Joined;
  try {
    issued = await rpc<Joined>("join_trip", {
      ...args,
      event_at: new Date().toISOString(),
      new_member_id: crypto.randomUUID(),
    });
  } catch (error) {
    // Migration 04 grants the two-argument wrapper to service_role. It supplies the clock and UUID.
    if (!(error instanceof TripServiceError) || !["42501", "PGRST202"].includes(error.code)) throw error;
    issued = await rpc<Joined>("join_trip", args);
  }
  return { trip_id: data.id, session_token: issued.session_token, member_id: issued.member_id };
}

/** Load the whole trip state tree for a session, with the session validated server-side. */
export async function authenticatedState(session: Session) {
  const [state, member] = await Promise.all([
    tripRpc<TripState>("get_trip_state", session),
    memberForToken(session.trip_id, session.session_token),
  ]);
  if (member !== session.member_id || !state.members.some(({ id }) => id === member)) {
    throw new TripServiceError("PT401", "Invalid trip session");
  }
  return state;
}

/** Enable or disable a trip's public recap link (admin only). */
export function recapShareRpc(name: RecapShareRpc, session: Session) {
  return rpc<string | null>(name, { p_trip_id: session.trip_id, p_session_token: session.session_token });
}

/** Fetch a frozen recap by its share token; null for invalid or revoked tokens. */
export function getRecapByToken(token: string) {
  return rpc<TripRecap | null>("get_recap_by_token", { p_token: token });
}
