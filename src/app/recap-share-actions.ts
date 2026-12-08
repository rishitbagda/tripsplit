"use server";

import { revalidatePath } from "next/cache";
import { recapShareRpc } from "../lib/server/supabase-admin";
import { parseRecapShareOperation } from "../lib/trip/trip-forms";
import { assertSameOrigin, getSession } from "../lib/server/trip-session";

export async function updateRecapShare(operation: "enable" | "disable") {
  const rpc = parseRecapShareOperation(operation);
  await assertSameOrigin();
  const session = await getSession();
  if (!session) throw new Error("Invalid trip session.");
  await recapShareRpc(rpc, session);
  revalidatePath("/trip");
}
