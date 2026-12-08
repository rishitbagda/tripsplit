import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRoutePoints,
  geoCacheKey,
  parseCachedGeo,
  parseNominatim,
  GEO_MISS_TTL_MS,
} from "../../src/lib/route/geo";

test("geoCacheKey normalizes case and whitespace", () => {
  assert.equal(geoCacheKey("  Jaipur "), geoCacheKey("jaipur"));
  assert.notEqual(geoCacheKey("Jaipur"), geoCacheKey("Ajmer"));
});

test("parseCachedGeo returns hits, respects miss TTL, retries corrupt entries", () => {
  const hit = parseCachedGeo(JSON.stringify({ kind: "hit", lat: 26.9, lon: 75.8 }));
  assert.deepEqual(hit, { lat: 26.9, lon: 75.8 });
  const freshMiss = parseCachedGeo(JSON.stringify({ kind: "miss", at: 1000 }), 1000 + GEO_MISS_TTL_MS - 1);
  assert.equal(freshMiss, null);
  const staleMiss = parseCachedGeo(JSON.stringify({ kind: "miss", at: 1000 }), 1000 + GEO_MISS_TTL_MS + 1);
  assert.equal(staleMiss, "retry");
  assert.equal(parseCachedGeo("not json"), "retry");
  assert.equal(parseCachedGeo(null), "retry");
  assert.equal(parseCachedGeo(JSON.stringify({ kind: "hit", lat: "x", lon: 1 })), "retry");
});

test("buildRoutePoints keeps route order and skips unresolved stops", () => {
  const stops = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const coords = new Map([
    ["a", { lat: 28.6, lon: 77.2 }],
    ["c", { lat: 24.6, lon: 73.7 }],
  ]);
  const points = buildRoutePoints(stops, coords);
  assert.deepEqual(
    points.map(({ stop }) => stop.id),
    ["a", "c"],
  );
  assert.deepEqual(points[0].point, [28.6, 77.2]);
  assert.equal(buildRoutePoints(stops, new Map()).length, 0);
});

test("parseNominatim reads the first result and rejects junk", () => {
  assert.deepEqual(parseNominatim([{ lat: "26.9124", lon: "75.7873" }]), { lat: 26.9124, lon: 75.7873 });
  assert.equal(parseNominatim([]), null);
  assert.equal(parseNominatim([{ lat: "abc", lon: "75.7" }]), null);
  assert.equal(parseNominatim({}), null);
});

test("parseNominatim rejects missing and blank coordinates without losing zero", () => {
  assert.equal(parseNominatim([null]), null);
  assert.equal(parseNominatim([{ lat: "", lon: "75.7" }]), null);
  assert.equal(parseNominatim([{ lat: "26.9", lon: " " }]), null);
  assert.equal(parseNominatim([{ lat: null, lon: "75.7" }]), null);
  assert.deepEqual(parseNominatim([{ lat: 0, lon: "0" }]), { lat: 0, lon: 0 });
});
