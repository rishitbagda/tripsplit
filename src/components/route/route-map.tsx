"use client";

/** Route map tab: stop pins and journey legs on an interactive map, with per-stop photos and travel times. */

import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  buildRoutePoints,
  geoCacheKey,
  nominatimUrl,
  parseCachedGeo,
  parseNominatim,
  type Coords,
} from "../../lib/route/geo";
import type { Stop } from "../../lib/trip/trip-types";

type Status = "loading" | "ready" | "unavailable";

const GEO_GAP_MS = 1100; // Nominatim allows about one lookup per second.

async function lookupStop(name: string): Promise<Coords | null> {
  try {
    const cached = parseCachedGeo(window.localStorage.getItem(geoCacheKey(name)));
    if (cached !== "retry") return cached;
    const response = await fetch(nominatimUrl(name), { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`geocode ${response.status}`);
    const hit = parseNominatim(await response.json());
    window.localStorage.setItem(
      geoCacheKey(name),
      JSON.stringify(hit ? { kind: "hit", ...hit } : { kind: "miss", at: Date.now() }),
    );
    return hit;
  } catch {
    // Skip an unresolved stop so the other route points can still render.
    return null;
  }
}

type RoutePoints = ReturnType<typeof buildRoutePoints<Stop>>;

function drawRouteMap(L: typeof import("leaflet"), container: HTMLDivElement, points: RoutePoints) {
  const instance = L.map(container, { scrollWheelZoom: false, attributionControl: true });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(instance);
  const latLngs = points.map(({ point }) => point);
  points.forEach(({ stop, point }, index) => {
    L.circleMarker(point, {
      radius: 9,
      color: index === 0 ? "#7bd88a" : "#e8a33d",
      weight: 2,
      fillColor: "#1c1712",
      fillOpacity: 0.9,
    })
      .addTo(instance)
      .bindTooltip(`${index + 1}. ${stop.name}`, { permanent: true, direction: "top", offset: [0, -10] });
  });
  if (latLngs.length > 1) {
    L.polyline(latLngs, { color: "#e8a33d", weight: 3, dashArray: "6 8" }).addTo(instance);
    instance.fitBounds(L.latLngBounds(latLngs).pad(0.25));
  } else {
    instance.setView(latLngs[0], 10);
  }
  return instance;
}

export function RouteMap({ stops }: { stops: Stop[] }) {
  const [status, setStatus] = useState<Status>("loading");
  const [points, setPoints] = useState<RoutePoints>([]);
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);

  // Resolve stop names to coordinates, one lookup per second, cached locally.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const coords = new Map<string, Coords>();
      for (const stop of stops) {
        if (cancelled) return;
        const hit = await lookupStop(stop.name);
        if (hit) coords.set(stop.id, hit);
        await new Promise((resolve) => setTimeout(resolve, GEO_GAP_MS));
      }
      if (cancelled) return;
      const resolved = buildRoutePoints(stops, coords);
      setPoints(resolved);
      setStatus(resolved.length ? "ready" : "unavailable");
    })();
    return () => {
      cancelled = true;
    };
  }, [stops]);

  // Draw the map once points are known.
  useEffect(() => {
    if (status !== "ready" || !container.current || map.current) return;
    let disposed = false;
    (async () => {
      const L = await import("leaflet");
      if (disposed || !container.current || map.current) return;
      map.current = drawRouteMap(L, container.current, points);
    })();
    return () => {
      disposed = true;
    };
  }, [status, points]);

  // Tear the map down when the card unmounts.
  useEffect(
    () => () => {
      map.current?.remove();
      map.current = null;
    },
    [],
  );

  return (
    <section className="glass map-card" aria-label="Route map">
      <h3>Route map</h3>
      {status === "loading" && <p className="map-note">Locating stops on the map…</p>}
      {status === "unavailable" && (
        <p className="map-note">The map could not load right now; the full route is listed below.</p>
      )}
      <div ref={container} className="map-canvas" hidden={status !== "ready"} role="presentation" />
      {status === "ready" && points.length < stops.length && (
        <p className="map-note">
          {stops.length - points.length} stop(s) could not be located and are skipped on the map.
        </p>
      )}
    </section>
  );
}
