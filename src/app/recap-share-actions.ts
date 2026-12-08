"use server";

import { revalidatePath } from "next/cache";
import { recapShareRpc } from "../lib/server/supabase-admin";
import { assertSameOrigin, getSession } from "../lib/server/trip-session";

export async function updateRecapShare(operation: "enable" | "disable") {
  await assertSameOrigin();
  const session = await getSession();
  if (!session) throw new Error("Invalid trip session.");
  await recapShareRpc(operation === "disable" ? "disable_recap_share" : "enable_recap_share", session);
  revalidatePath("/trip");
}
