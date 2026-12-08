import assert from "node:assert/strict";
import { test } from "node:test";
import { categorySharePercent, topRecapHighlight } from "../../src/lib/trip/recap";

test("spending ties are resolved by name then id independent of input order", () => {
  const winner = { name: "Aman", id: "a", paise: 250 };
  const entries = [winner, { name: "Aman", id: "b", paise: 250 }, { name: "Riya", id: "a", paise: 250 }];
  assert.equal(topRecapHighlight(entries), winner);
  assert.equal(topRecapHighlight(entries.reverse()), winner);
});

test("one expense supplies all highlights and a day without expenses never wins", () => {
  const paise = 501;
  assert.equal(topRecapHighlight([{ name: "Aman", paise }])?.name, "Aman");
  assert.equal(
    topRecapHighlight([
      { name: "2026-12-07", paise: 0 },
      { name: "2026-12-08", paise },
    ])?.name,
    "2026-12-08",
  );
  assert.equal(topRecapHighlight([{ name: "2026-12-07", paise: 0 }]), null);
  assert.equal(topRecapHighlight([]), null);
  assert.equal(topRecapHighlight([{ name: "stay", paise }])?.name, "stay");
  assert.equal(categorySharePercent(paise, paise), 100n);
});

test("category share rounds to the nearest whole percent in integer arithmetic", () => {
  assert.equal(categorySharePercent(0, 0), 0n);
  assert.equal(categorySharePercent(1, 8), 13n);
  assert.equal(categorySharePercent(1, 3), 33n);
  assert.equal(categorySharePercent(Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER), 100n);
});
