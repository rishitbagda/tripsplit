/**
 * Server-side trip session handling. A trip session is a random 256-bit
 * token, stored hashed in Postgres and carried in an httpOnly cookie, that
 * proves membership of one trip. Helpers here read and write that cookie and
 * enforce same-origin on mutations.
 */

import "server-only";
import type { CookieOptions } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import type { Session } from "./supabase-admin";

/** Name of the httpOnly cookie carrying the trip session. */
export const sessionCookie = "tripsplit_session";
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const token = /^[\da-f]{64}$/i;

/** Read and validate the trip session cookie, or null when absent/malformed. */
export async function getSession(): Promise<Session | null> {
  try {
    const raw = (await cookies()).get(sessionCookie)?.value;
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (
      typeof value.trip_id === "string" &&
      uuid.test(value.trip_id) &&
      typeof value.member_id === "string" &&
      uuid.test(value.member_id) &&
      typeof value.session_token === "string" &&
      token.test(value.session_token)
    ) {
      return { trip_id: value.trip_id, member_id: value.member_id, session_token: value.session_token };
    }
  } catch {
    // Treat malformed cookies as expired sessions.
  }
  return null;
}

/** Write the trip session cookie; pass null to clear it. */
export async function setSession(session: Session | null) {
  const options: CookieOptions = {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    ...(session ? {} : { maxAge: 0 }),
  };
  (await cookies()).set(sessionCookie, session ? JSON.stringify(session) : "", options);
}

/** Reject mutations whose Origin header does not match this host (CSRF guard). */
export async function assertSameOrigin() {
  const request = await headers();
  const origin = request.get("origin");
  const host = request.get("host");
  const protocol = request.get("x-forwarded-proto");
  // Next.js also validates Server Action requests. Require an exact browser origin host here.
  if (origin && host) {
    const source = new URL(origin);
    if (
      source.origin === origin &&
      /^https?:$/.test(source.protocol) &&
      source.host === host.toLowerCase() &&
      (!protocol || source.protocol === `${protocol}:`)
    )
      return;
  }
  throw new Error("The request must come from this site.");
}
