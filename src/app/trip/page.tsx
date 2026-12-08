import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { TripShell } from "../../components/trip/trip-shell";
import {
  authenticatedState,
  budgetRpc,
  paymentRpc,
  recapShareRpc,
  TripServiceError,
  upiRpc,
} from "../../lib/server/supabase-admin";
import { getSession, sessionCookie } from "../../lib/server/trip-session";
import { dateInZone, type SettlementPayment } from "../../lib/trip/trip-types";

import type { TripBudget } from "../../lib/money/budget";

export default async function TripPage() {
  const session = await getSession();
  if (!session) redirect((await cookies()).has(sessionCookie) ? "/session/reset" : "/");

  try {
    // Start every read at once so the page costs one database round trip instead of two.
    const extras = Promise.all([
      paymentRpc<SettlementPayment[]>("list_settlement_payments", session)
        .then((rows) => (Array.isArray(rows) ? rows : undefined))
        .catch(() => undefined),
      upiRpc<Record<string, string>>("list_member_upi", session).catch(() => undefined),
      budgetRpc<TripBudget | null>("get_trip_budget", session).catch(() => undefined),
    ]);
    extras.catch(() => undefined);
    const state = await authenticatedState(session);
    const actor = state.members.find(({ id }) => id === session.member_id);
    const share =
      state.trip.status === "closed" && actor?.role === "admin" && !actor.left_at
        ? recapShareRpc("get_recap_share", session).catch(() => undefined)
        : undefined;
    const [[allPayments, allUpi, budget], recapToken] = await Promise.all([extras, share]);
    const payments = state.trip.status === "closed" ? allPayments : undefined;
    const memberUpi = state.trip.base_currency === "INR" ? allUpi : undefined;
    return (
      <TripShell
        state={{ ...state, budget }}
        payments={payments}
        recapToken={recapToken}
        memberUpi={memberUpi}
        memberId={session.member_id}
        today={dateInZone(state.trip.time_zone)}
      />
    );
  } catch (error) {
    if (error instanceof TripServiceError && error.code === "PT401") redirect("/session/reset");
    throw error;
  }
}
