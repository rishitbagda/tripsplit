import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { TripShell } from "../../components/trip-shell";
import { authenticatedState, budgetRpc, paymentRpc, TripServiceError, upiRpc } from "../../lib/supabase-admin";
import { getSession, sessionCookie } from "../../lib/trip-session";
import { dateInZone, type SettlementPayment } from "../../lib/trip-types";

import type { TripBudget } from "../../lib/budget";

export default async function TripPage() {
  const session = await getSession();
  if (!session) redirect((await cookies()).has(sessionCookie) ? "/session/reset" : "/");

  try {
    const state = await authenticatedState(session);
    const [payments, memberUpi, budget] = await Promise.all([
      state.trip.status === "closed"
        ? paymentRpc<SettlementPayment[]>("list_settlement_payments", session)
          .then((rows) => Array.isArray(rows) ? rows : undefined)
          .catch(() => undefined)
        : undefined,
      state.trip.base_currency === "INR"
        ? upiRpc<Record<string, string>>("list_member_upi", session)
          .catch(() => undefined)
        : undefined,
      budgetRpc<TripBudget | null>("get_trip_budget", session).catch(() => undefined),
    ]);
    return <TripShell state={{ ...state, budget }} payments={payments} memberUpi={memberUpi} memberId={session.member_id} today={dateInZone(state.trip.time_zone)} />;
  } catch (error) {
    if (error instanceof TripServiceError && error.code === "PT401") redirect("/session/reset");
    throw error;
  }
}
