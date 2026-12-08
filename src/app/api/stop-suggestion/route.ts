import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  SUGGESTION_DAILY_CAP,
  SUGGESTION_MODEL,
  buildSuggestionPrompt,
  normalizeStopName,
  parseGeminiText,
  parseSuggestionCard,
  staticSuggestion,
} from "../../../lib/route/suggestions";

export const dynamic = "force-dynamic";

// Fallback daily counter for when the database cache is not reachable yet.
// Per serverless instance only; the SQL counter is the durable one.
const memoryUsage = { day: "", calls: 0 };

function memoryCallsToday(): number {
  const today = new Date().toISOString().slice(0, 10);
  if (memoryUsage.day !== today) {
    memoryUsage.day = today;
    memoryUsage.calls = 0;
  }
  return memoryUsage.calls;
}

function admin() {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return null;
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function cachedBody(name: string): Promise<string | null> {
  try {
    const { data, error } = (await admin()?.rpc("get_stop_suggestion", { p_name: name })) ?? {};
    if (error || !data) return null;
    return typeof data === "string" ? data : null;
  } catch {
    // A cache failure should fall through to the live suggestion path.
    return null;
  }
}

async function callsToday(): Promise<number> {
  try {
    const { data, error } = (await admin()?.rpc("suggestion_calls_today")) ?? {};
    if (error || typeof data !== "number") return memoryCallsToday();
    return data;
  } catch {
    // Use the per-instance counter while the database is unreachable.
    return memoryCallsToday();
  }
}

async function recordBody(name: string, body: string): Promise<void> {
  memoryUsage.calls += 1;
  try {
    await admin()?.rpc("record_stop_suggestion", { p_name: name, p_body: body });
  } catch {
    // Cache writes are best-effort; the card is still served.
  }
}

async function fetchSuggestion(stop: string): Promise<string | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${SUGGESTION_MODEL}:generateContent`,
      {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: buildSuggestionPrompt(stop) }] }],
          generationConfig: { maxOutputTokens: 300, temperature: 0.4 },
        }),
        signal: AbortSignal.timeout(10_000),
        cache: "no-store",
      },
    );
    if (!response.ok) return null;
    return parseGeminiText(await response.json());
  } catch {
    // An upstream failure leaves the suggestion unavailable.
    return null;
  }
}

export async function GET(request: Request) {
  const stop = new URL(request.url).searchParams.get("stop") ?? "";
  const name = normalizeStopName(stop);
  const unavailable = () => NextResponse.json({ status: "unavailable" });
  if (!name || name.length > 120) return unavailable();

  const canned = staticSuggestion(name);
  if (canned) {
    const card = parseSuggestionCard(canned);
    return card ? NextResponse.json({ status: "ok", source: "static", card }) : unavailable();
  }

  const cached = await cachedBody(name);
  if (cached) {
    const card = parseSuggestionCard(cached);
    return card ? NextResponse.json({ status: "ok", source: "cache", card }) : unavailable();
  }

  if ((await callsToday()) >= SUGGESTION_DAILY_CAP) return unavailable();

  const body = await fetchSuggestion(stop.trim());
  const card = body ? parseSuggestionCard(body) : null;
  if (!card) return unavailable();
  await recordBody(name, body!);
  return NextResponse.json({ status: "ok", source: "live", card });
}
