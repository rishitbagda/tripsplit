"use server";

import { revalidatePath } from "next/cache";
import { recapShareRpc } from "../lib/supabase-admin";
import { parseRecapShareOperation } from "../lib/trip-forms";
import { assertSameOrigin, getSession } from "../lib/trip-session";

export async function updateRecapShare(operation: "enable" | "disable") {
  const rpc = parseRecapShareOperation(operation);
  await assertSameOrigin();
  const session = await getSession();
  if (!session) throw new Error("Invalid trip session.");
  await recapShareRpc(rpc, session);
  revalidatePath("/trip");
}
