// Geocoding helpers for the route map. Pure and deterministic; the network
// calls live in the client component. Cached results are stored in
// localStorage so each visitor looks up a place name at most once.

export type Coords = { lat: number; lon: number };

export type CachedGeo =
  | { kind: "hit"; lat: number; lon: number }
  | { kind: "miss"; at: number };

export const GEO_CACHE_PREFIX = "ts-geo:";
// Negative results are retried after a day; positive hits never expire.
export const GEO_MISS_TTL_MS = 24 * 60 * 60 * 1000;

export function geoCacheKey(name: string): string {
  return GEO_CACHE_PREFIX + name.trim().toLowerCase();
}

export function parseCachedGeo(raw: string | null, now = Date.now()): Coords | null | "retry" {
  if (!raw) return "retry";
  try {
    const parsed = JSON.parse(raw) as CachedGeo;
    if (parsed.kind === "hit" && Number.isFinite(parsed.lat) && Number.isFinite(parsed.lon)) {
      return { lat: parsed.lat, lon: parsed.lon };
    }
    if (parsed.kind === "miss" && now - parsed.at < GEO_MISS_TTL_MS) return null;
  } catch {
    // Corrupt cache entry: treat as needing a fresh lookup.
  }
  return "retry";
}

// Ordered map points for stops that resolved, in route order. Unresolved
// stops are skipped so the polyline still follows the itinerary.
export function buildRoutePoints<T extends { id: string }>(
  stops: T[],
  coords: ReadonlyMap<string, Coords>,
): { stop: T; point: [number, number] }[] {
  return stops.flatMap((stop) => {
    const hit = coords.get(stop.id);
    return hit ? [{ stop, point: [hit.lat, hit.lon] as [number, number] }] : [];
  });
}

export function nominatimUrl(name: string): string {
  const q = encodeURIComponent(name.trim());
  return `https://nominatim.openstreetmap.org/search?q=${q}&format=jsonv2&limit=1`;
}

export function parseNominatim(body: unknown): Coords | null {
  if (!Array.isArray(body) || !body.length) return null;
  const first = body[0] as { lat?: string; lon?: string };
  const lat = Number(first.lat);
  const lon = Number(first.lon);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}
