import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSuggestionPrompt,
  normalizeStopName,
  parseGeminiText,
  parseSuggestionCard,
  staticSuggestion,
  SUGGESTION_DAILY_CAP,
} from "../../src/lib/route/suggestions";

test("normalizeStopName trims, collapses and lowercases", () => {
  assert.equal(normalizeStopName("  New   Delhi "), "new delhi");
  assert.equal(normalizeStopName("JAIPUR"), "jaipur");
});

test("staticSuggestion serves every demo stop regardless of case", () => {
  for (const stop of ["Delhi", "Jaipur", "Ajmer", "Pushkar", "Udaipur"]) {
    const text = staticSuggestion(stop.toLowerCase());
    assert.ok(text, `missing static suggestion for ${stop}`);
    assert.ok(parseSuggestionCard(text!), `static suggestion for ${stop} does not parse`);
  }
  assert.equal(staticSuggestion("Mount Abu"), null);
});

test("buildSuggestionPrompt keeps the fixed format and embeds the stop", () => {
  const prompt = buildSuggestionPrompt("  Pushkar ");
  assert.match(prompt, /See: /);
  assert.match(prompt, /Eat: /);
  assert.match(prompt, /Tip: /);
  assert.match(prompt, /Stop: Pushkar$/);
});

test("parseGeminiText joins text parts and skips thoughts", () => {
  const data = {
    candidates: [
      { content: { parts: [{ text: "See: A\nEat: B\nTip: C" }, { text: "hidden reasoning", thought: true }] } },
    ],
  };
  assert.equal(parseGeminiText(data), "See: A\nEat: B\nTip: C");
  assert.equal(parseGeminiText({}), null);
  assert.equal(parseGeminiText({ candidates: [] }), null);
  assert.equal(parseGeminiText({ candidates: [{ content: { parts: [{ thought: true, text: "x" }] } }] }), null);
});

test("parseSuggestionCard splits the three sections", () => {
  const card = parseSuggestionCard("See: Fort, Lake, Temple\nEat: Kachori, Halwa\nTip: Go early.");
  assert.deepEqual(card, { see: ["Fort", "Lake", "Temple"], eat: ["Kachori", "Halwa"], tip: "Go early." });
  assert.equal(parseSuggestionCard("See: only"), null);
  assert.equal(parseSuggestionCard("random prose"), null);
});

test("the daily cap is far below the free-tier allowance", () => {
  assert.ok(SUGGESTION_DAILY_CAP <= 50);
});
