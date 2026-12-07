import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { TripShell } from "../../components/trip-shell";
import { authenticatedState, paymentRpc, TripServiceError } from "../../lib/supabase-admin";
import { getSession, sessionCookie } from "../../lib/trip-session";
import { dateInZone, type SettlementPayment } from "../../lib/trip-types";

export default async function TripPage() {
  const session = await getSession();
  if (!session) redirect((await cookies()).has(sessionCookie) ? "/session/reset" : "/");

  try {
    const state = await authenticatedState(session);
    const payments = state.trip.status === "closed"
      ? await paymentRpc<SettlementPayment[]>("list_settlement_payments", session)
        .then((rows) => Array.isArray(rows) ? rows : undefined)
        .catch(() => undefined)
      : undefined;
    return <TripShell state={state} payments={payments} memberId={session.member_id} today={dateInZone(state.trip.time_zone)} />;
  } catch (error) {
    if (error instanceof TripServiceError && error.code === "PT401") redirect("/session/reset");
    throw error;
  }
}
