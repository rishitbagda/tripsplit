// Per-stop travel suggestions ("Around <stop>"). The LLM writes suggestion
// text only - it never touches money, dates or any stored trip data. Every
// live lookup is cached so a place is fetched at most once, and the demo
// trip's stops ship pre-generated so the demo never spends an API call.

import { demoSuggestions } from "./demo-suggestions";

export type SuggestionCard = { see: string[]; eat: string[]; tip: string };

export const SUGGESTION_MODEL = "gemini-3.5-flash-lite";
// Hard daily ceiling on live lookups, far below the free-tier allowance.
export const SUGGESTION_DAILY_CAP = 40;

export function normalizeStopName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function staticSuggestion(name: string): string | null {
  const key = normalizeStopName(name);
  for (const [stop, text] of Object.entries(demoSuggestions)) {
    if (normalizeStopName(stop) === key) return text;
  }
  return null;
}

export function buildSuggestionPrompt(stop: string): string {
  return [
    "You are helping a group of friends on a road trip in India. For the stop below, give a compact,",
    "practical suggestion card. Exactly this format, no preamble:",
    "See: <3 places, comma separated, each 2-5 words>",
    "Eat: <2 local foods, comma separated>",
    "Tip: <one sentence, practical, e.g. timing, booking, crowds>",
    `Stop: ${stop.trim()}`,
  ].join("\n");
}

// Pull the answer text out of a Gemini generateContent response, skipping
// any thought parts. Returns null when the shape is not what we expect.
export function parseGeminiText(data: unknown): string | null {
  if (typeof data !== "object" || data === null || !("candidates" in data) || !Array.isArray(data.candidates)) {
    return null;
  }
  const candidate: unknown = data.candidates[0];
  if (typeof candidate !== "object" || candidate === null || !("content" in candidate)) return null;
  const { content } = candidate;
  if (typeof content !== "object" || content === null || !("parts" in content) || !Array.isArray(content.parts)) {
    return null;
  }

  const parts: unknown[] = content.parts;
  const answer: string[] = [];
  for (const part of parts) {
    if (typeof part !== "object" || part === null || Array.isArray(part)) return null;
    if ("thought" in part && typeof part.thought !== "boolean") return null;
    if (!("text" in part)) continue;
    if (typeof part.text !== "string") return null;
    if (part.text && !("thought" in part && part.thought)) answer.push(part.text);
  }
  return answer.join("\n").trim() || null;
}

export function parseSuggestionCard(text: unknown): SuggestionCard | null {
  if (typeof text !== "string") return null;
  const see = /^See:([^\r\n]*)$/m.exec(text)?.[1];
  const eat = /^Eat:([^\r\n]*)$/m.exec(text)?.[1];
  const tip = /^Tip:([^\r\n]*)$/m.exec(text)?.[1].trim();
  if (!see || !eat || !tip) return null;

  const list = (value: string) =>
    value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  const places = list(see);
  const food = list(eat);
  return places.length && food.length ? { see: places, eat: food, tip } : null;
}
