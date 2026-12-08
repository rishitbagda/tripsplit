"use client";

/** Route editor: add, reorder, edit and remove stops, pick the travel mode for each leg, and set per-stop times and notes. */

import { useState } from "react";
import { stopPhoto } from "../../lib/route/stop-photos";
import { RouteMap } from "./route-map";
import { StopSuggestions } from "./stop-suggestions";
import { legModes, type Stop, type TripState } from "../../lib/trip/trip-types";
import { useTripWritePending, WriteForm, type Report } from "../trip/trip-write";

function scheduleValue(value: string | null | undefined) {
  return value ? new Date(value).toISOString().slice(0, 19) : "";
}

const scheduleLabel = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export function Route({
  state,
  report,
  editable,
  selectStop,
}: {
  state: TripState;
  report: Report;
  editable: boolean;
  selectStop: (id: string) => void;
}) {
  const { stops, legs, trip } = state;
  const [editor, setEditor] = useState<{ stop?: Stop; version: number }>();
  const version = trip.route_version;
  const pending = useTripWritePending();

  function reorder(index: number, offset: number) {
    const ids = stops.map(({ id }) => id);
    [ids[index], ids[index + offset]] = [ids[index + offset], ids[index]];
    return ids;
  }

  return (
    <div className="stack">
      <div className="section-head">
        <h2>Route</h2>
        {editable && !editor && (
          <button className="solid" disabled={pending} onClick={() => setEditor({ version })}>
            Add stop
          </button>
        )}
      </div>
      {editable && editor && (
        <WriteForm
          className="glass form-card"
          operation={{ kind: "save-stop", id: editor.stop?.id, version: editor.version }}
          report={report}
          onDone={() => setEditor(undefined)}
          onConflict={() => setEditor(undefined)}
        >
          {(pending) => (
            <>
              <h3>{editor.stop ? "Edit stop" : "Add stop"}</h3>
              <label>
                Stop name
                <input name="name" required defaultValue={editor.stop?.name} />
              </label>
              <input type="hidden" name="position" value={editor.stop?.position ?? stops.length} />
              <div className="field-pair">
                <label>
                  Planned arrival (UTC)
                  <input
                    name="planned_arrival"
                    type="datetime-local"
                    step="1"
                    defaultValue={scheduleValue(editor.stop?.planned_arrival)}
                  />
                </label>
                <label>
                  Planned departure (UTC)
                  <input
                    name="planned_departure"
                    type="datetime-local"
                    step="1"
                    defaultValue={scheduleValue(editor.stop?.planned_departure)}
                  />
                </label>
              </div>
              <label>
                Stay duration
                <input
                  name="stay_duration"
                  defaultValue={editor.stop?.stay_duration ?? ""}
                  placeholder="2 days or 04:30"
                />
              </label>
              <label>
                Notes
                <textarea name="notes" defaultValue={editor.stop?.notes ?? ""} />
              </label>
              <div className="actions">
                <button className="solid" disabled={pending}>
                  Save stop
                </button>
                <button type="button" onClick={() => setEditor(undefined)}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </WriteForm>
      )}
      {!stops.length && (
        <div className="glass empty">
          <h3>No stops yet</h3>
          <p>Add a stop to start mapping your route.</p>
        </div>
      )}
      {stops.length > 0 && <RouteMap stops={stops} />}
      <ol className="itinerary">
        {stops.map((stop, index) => {
          const leg =
            index > 0
              ? legs.find((item) => item.from_stop_id === stops[index - 1].id && item.to_stop_id === stop.id)
              : undefined;
          const photo = stopPhoto(stop.name);
          return (
            <li key={stop.id}>
              {leg && (
                <div className="leg">
                  {editable ? (
                    <WriteForm
                      key={`${leg.mode}-${version}`}
                      className="leg-form"
                      operation={{ kind: "leg", from: leg.from_stop_id, to: leg.to_stop_id, version }}
                      report={report}
                    >
                      {(pending) => (
                        <>
                          <label>
                            {stops[index - 1].name} → {stop.name}
                            <select
                              name="mode"
                              disabled={pending}
                              aria-label={`Travel mode to ${stop.name}`}
                              defaultValue={leg.mode}
                            >
                              {legModes.map((mode) => (
                                <option key={mode}>{mode}</option>
                              ))}
                            </select>
                          </label>
                          <button disabled={pending}>Save mode</button>
                        </>
                      )}
                    </WriteForm>
                  ) : (
                    <p>
                      <span className="accent">↓</span> {leg.mode}
                    </p>
                  )}
                </div>
              )}
              <article
                className="stop-panel"
                style={photo ? ({ "--photo": `url("${photo}")` } as React.CSSProperties) : undefined}
                aria-label={stop.name}
              >
                <button className="stop-title" onClick={() => selectStop(stop.id)}>
                  {stop.name}
                </button>
                {stop.stay_duration && <p>Stay · {stop.stay_duration}</p>}
                {stop.planned_arrival && <p>Arrival · {scheduleLabel.format(new Date(stop.planned_arrival))} UTC</p>}
                {stop.planned_departure && (
                  <p>Departure · {scheduleLabel.format(new Date(stop.planned_departure))} UTC</p>
                )}
                {stop.notes && <p>{stop.notes}</p>}
                <StopSuggestions name={stop.name} />
                {editable && (
                  <div className="actions">
                    <button disabled={pending} onClick={() => setEditor({ stop, version })}>
                      Edit stop
                    </button>
                    {index > 0 && (
                      <WriteForm operation={{ kind: "reorder", ids: reorder(index, -1), version }} report={report}>
                        {(pending) => (
                          <button disabled={pending} aria-label={`Move ${stop.name} up`}>
                            ↑
                          </button>
                        )}
                      </WriteForm>
                    )}
                    {index < stops.length - 1 && (
                      <WriteForm operation={{ kind: "reorder", ids: reorder(index, 1), version }} report={report}>
                        {(pending) => (
                          <button disabled={pending} aria-label={`Move ${stop.name} down`}>
                            ↓
                          </button>
                        )}
                      </WriteForm>
                    )}
                    <WriteForm
                      operation={{ kind: "remove-stop", id: stop.id, version }}
                      report={report}
                      confirmText={`Remove ${stop.name}?`}
                    >
                      {(pending) => (
                        <button className="danger" disabled={pending}>
                          Remove stop
                        </button>
                      )}
                    </WriteForm>
                  </div>
                )}
              </article>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
