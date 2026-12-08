"use client";

/** "Around this stop" suggestion cards (see / eat / tip) from the cached suggestion service. Never touches trip data. */

import { useState } from "react";
import type { SuggestionCard } from "../../lib/route/suggestions";

type State = { kind: "closed" } | { kind: "loading" } | { kind: "ok"; card: SuggestionCard } | { kind: "unavailable" };

export function StopSuggestions({ name }: { name: string }) {
  const [state, setState] = useState<State>({ kind: "closed" });

  async function open() {
    if (state.kind !== "closed") {
      setState({ kind: "closed" });
      return;
    }
    setState({ kind: "loading" });
    try {
      const response = await fetch(`/api/stop-suggestion?stop=${encodeURIComponent(name)}`);
      const data = await response.json();
      setState(data?.status === "ok" && data.card ? { kind: "ok", card: data.card } : { kind: "unavailable" });
    } catch {
      // Show the unavailable state when the suggestion request fails.
      setState({ kind: "unavailable" });
    }
  }

  return (
    <div className="stop-suggestions">
      <button type="button" className="link-like" aria-expanded={state.kind !== "closed"} onClick={open}>
        {state.kind === "closed" ? `Around ${name}` : "Hide suggestions"}
      </button>
      {state.kind === "loading" && <p className="map-note">Finding suggestions…</p>}
      {state.kind === "unavailable" && <p className="map-note">Suggestions unavailable right now.</p>}
      {state.kind === "ok" && (
        <div className="suggestion-card">
          <p>
            <strong>See</strong> · {state.card.see.join(", ")}
          </p>
          <p>
            <strong>Eat</strong> · {state.card.eat.join(", ")}
          </p>
          <p>
            <strong>Tip</strong> · {state.card.tip}
          </p>
        </div>
      )}
    </div>
  );
}
