"use client";

/** Trip screen shell: tab bar, header and refresh-based sync - pages re-read the trip after every change and on a focus/interval poll. */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type CSSProperties } from "react";
import { stopPhoto } from "../../lib/route/stop-photos";
import { dayLabel, money, type SettlementPayment, type TripState } from "../../lib/trip/trip-types";
import { Expenses } from "../expenses/expenses";
import { Members } from "./members";
import { Route } from "../route/route";
import { RecapShare } from "../recap/recap-share";
import { TripAnalysis } from "./analysis";
import { TripWriteProvider, useTripWritePending, WriteForm } from "./trip-write";

type Section = "Expenses" | "Route" | "Members" | "Settings" | "Close" | "Analysis";

/** How often the trip screen re-reads state while the tab is visible. */
const POLL_INTERVAL_MS = 20_000;

export function TripShell({
  state,
  memberId,
  today,
  payments,
  memberUpi,
  recapToken,
  readOnly = false,
}: {
  state: TripState;
  memberId?: string;
  today: string;
  payments?: SettlementPayment[];
  memberUpi?: Record<string, string>;
  readOnly?: boolean;
  recapToken?: string | null;
}) {
  const { trip, stops, legs, members, expenses } = state;
  const actor = members.find(({ id }) => id === memberId);
  const closed = trip.status === "closed";
  const admin = !readOnly && actor?.role === "admin" && !actor.left_at;
  const editable = !readOnly && !!actor && !actor.left_at && !closed;
  const sections: Section[] = ["Expenses", "Route", "Members"];
  if (admin && !closed) sections.push("Settings", "Close");
  if (closed && trip.close_analysis) sections.push("Analysis");
  const [section, setSection] = useState<Section>(closed && trip.close_analysis ? "Analysis" : "Expenses");
  const current = sections.includes(section) ? section : closed && section === "Close" ? "Analysis" : "Expenses";
  const [selectedStop, setSelectedStop] = useState<string>();
  const [notice, setNotice] = useState("");
  const datedStops = [...stops].reverse();
  const stop =
    stops.find(({ id }) => id === selectedStop) ??
    datedStops.find(({ planned_arrival }) => planned_arrival && planned_arrival.slice(0, 10) <= today) ??
    (readOnly ? datedStops[0] : stops[0]);
  const photo = stopPhoto(stop?.name) ?? stopPhoto(trip.destination) ?? stopPhoto(trip.origin);
  const total = expenses.reduce((sum, expense) => sum + expense.amount_minor, 0);
  const dayNumber =
    trip.start_date && today && today >= trip.start_date && (!trip.end_date || today <= trip.end_date)
      ? (Date.parse(today) - Date.parse(trip.start_date)) / 86_400_000 + 1
      : null;
  const spentToday = expenses
    .filter((expense) => expense.expense_date === today)
    .reduce((sum, expense) => sum + expense.amount_minor, 0);
  const invite = `/join/${encodeURIComponent(trip.join_code)}`;
  const [copyLabel, setCopyLabel] = useState("Copy invite link");

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(new URL(invite, window.location.origin).href);
      setCopyLabel("Link copied");
    } catch {
      // The visible invite link can still be copied manually.
      setCopyLabel("Copy from the invite link");
    }
  }

  function selectSection(next: Section) {
    setSection(next);
    setNotice("");
  }

  return (
    <TripWriteProvider>
      <main className="trip-layout">
        {!readOnly && <TripRefresh poll={closed || current === "Analysis" || current === "Members"} />}
        {readOnly && (
          <div className="demo-banner">
            Demo snapshot — <Link href="/">create your own trip to play live</Link>
          </div>
        )}
        <header className="trip-hero" style={photo ? ({ "--photo": `url("${photo}")` } as CSSProperties) : undefined}>
          <div className="hero-top">
            <Link href="/" className="eyebrow">
              TripSplit
            </Link>
            <span className="glass status">
              {closed ? "Trip closed" : `${members.filter((member) => !member.left_at).length} travellers`}
            </span>
          </div>
          <h1>{trip.name}</h1>
          <p className="trip-subtitle">
            {(stops.length >= 2
              ? [...stops].sort((a, b) => a.position - b.position).map(({ name }) => name)
              : [trip.origin, trip.destination].filter(Boolean)
            ).join(" → ")}
            {(trip.start_date || trip.end_date) && (
              <span>{[trip.start_date, trip.end_date].flatMap((day) => (day ? [dayLabel(day)] : [])).join(" – ")}</span>
            )}
          </p>
          {!readOnly && (
            <div className="invite glass">
              <span>
                Invite code <code>{trip.join_code}</code>
              </span>
              <Link href={invite}>Invite link</Link>
              <button type="button" onClick={copyInvite}>
                {copyLabel}
              </button>
            </div>
          )}
          <div className="hero-overview">
            {!!stops.length && (
              <nav className="journey" aria-label="Journey stops">
                {stops.map((item) => {
                  const image = stopPhoto(item.name);
                  const leg = legs.find(({ to_stop_id }) => to_stop_id === item.id);
                  return (
                    <button
                      type="button"
                      key={item.id}
                      className={item.id === stop?.id ? "current" : ""}
                      aria-pressed={item.id === stop?.id}
                      onClick={() => setSelectedStop(item.id)}
                    >
                      <span className="medallion" style={image ? { backgroundImage: `url("${image}")` } : undefined}>
                        {!image && item.name.slice(0, 1)}
                      </span>
                      <strong>{item.name}</strong>
                      <small>{leg?.mode ?? "Start"}</small>
                    </button>
                  );
                })}
              </nav>
            )}
            <p className="destination display">
              {readOnly && dayNumber && <>Day {dayNumber}, </>}
              <em>{stop?.name || trip.destination || trip.origin || "Your journey"}</em>
            </p>
            <div className="stats">
              <div>
                <span className="eyebrow">Trip total</span>
                <strong className="amount">{money(total)}</strong>
              </div>
              <div>
                <span className="eyebrow">{readOnly ? "Spent that day" : "Spent today"}</span>
                <strong className="amount">{money(spentToday)}</strong>
              </div>
              {actor && (
                <div>
                  <span className="eyebrow">Your net</span>
                  <strong className="amount">{money(state.net_balances[actor.id] ?? 0)}</strong>
                </div>
              )}
            </div>
            <div className="travellers">
              {members.map((member) => (
                <span className="glass traveller" key={member.id}>
                  <span className="avatar" aria-hidden>
                    {member.name.slice(0, 1)}
                  </span>
                  <span>
                    {member.name}
                    <small>{member.role === "admin" ? "Admin" : member.left_at ? "Left trip" : "Member"}</small>
                  </span>
                </span>
              ))}
            </div>
          </div>
        </header>
        <div className="trip-panel">
          <nav className="sections" aria-label="Trip sections">
            {sections.map((item) => (
              <button
                type="button"
                key={item}
                aria-current={current === item ? "page" : undefined}
                onClick={() => selectSection(item)}
              >
                {item}
              </button>
            ))}
          </nav>
          {notice && (
            <p className="notice glass" role="status">
              {notice}
            </p>
          )}
          {current === "Expenses" && (
            <Expenses
              state={state}
              memberId={memberId}
              today={today}
              photo={photo}
              admin={admin}
              editable={editable}
              report={setNotice}
            />
          )}
          {current === "Route" && (
            <Route state={state} editable={editable} report={setNotice} selectStop={setSelectedStop} />
          )}
          {current === "Members" && (
            <Members
              state={state}
              memberId={memberId}
              admin={admin}
              editable={editable}
              mayLeave={!readOnly && !!actor && !actor.left_at}
              report={setNotice}
              memberUpi={!readOnly ? memberUpi : undefined}
            />
          )}
          {current === "Settings" && (
            <div className="stack">
              <h2>Settings</h2>
              <WriteForm
                className="glass form-card"
                key={[trip.name, trip.start_date, trip.end_date].join("|")}
                operation={{ kind: "settings" }}
                report={setNotice}
                onDone={() => setNotice("Trip settings saved.")}
              >
                {(pending) => (
                  <>
                    <label>
                      Trip name
                      <input name="name" defaultValue={trip.name} required />
                    </label>
                    <div className="field-pair">
                      <label>
                        Start date
                        <input name="start_date" type="date" defaultValue={trip.start_date ?? ""} />
                      </label>
                      <label>
                        End date
                        <input name="end_date" type="date" defaultValue={trip.end_date ?? ""} />
                      </label>
                    </div>
                    <button className="solid" disabled={pending}>
                      Save settings
                    </button>
                  </>
                )}
              </WriteForm>
            </div>
          )}
          {current === "Close" && (
            <div className="stack">
              <h2>Close</h2>
              <WriteForm
                className="glass form-card"
                operation={{ kind: "close" }}
                report={setNotice}
                confirmText="Close this trip and generate its final settlement?"
                onDone={() => setSection("Analysis")}
              >
                {(pending) => (
                  <>
                    <p>Closing locks expenses and route changes, then generates the final ledger and settlement.</p>
                    <button className="solid" disabled={pending}>
                      Close trip
                    </button>
                  </>
                )}
              </WriteForm>
            </div>
          )}
          {current === "Analysis" && trip.close_analysis && (
            <TripAnalysis
              state={state}
              analysis={trip.close_analysis}
              paymentView={
                payments && actor && !readOnly
                  ? {
                      payments,
                      upi: memberUpi && { trip: trip.name, ids: memberUpi },
                      actorId: actor.id,
                      admin,
                      members,
                      timeZone: trip.time_zone,
                      report: setNotice,
                    }
                  : undefined
              }
            />
          )}
          {current === "Analysis" && closed && admin && recapToken !== undefined && <RecapShare token={recapToken} />}
          <footer className="trip-footer">
            {readOnly ? (
              <Link className="button solid" href="/">
                Create your own trip
              </Link>
            ) : (
              <WriteForm operation={{ kind: "switch" }} report={setNotice}>
                {(pending) => <button disabled={pending}>Switch trip</button>}
              </WriteForm>
            )}
          </footer>
        </div>
      </main>
    </TripWriteProvider>
  );
}

const editableField =
  "input:not([type=hidden], [type=radio], [type=checkbox], [type=submit], [type=button]), textarea, [contenteditable=true]";

function TripRefresh({ poll }: { poll: boolean }) {
  const router = useRouter();
  const pending = useTripWritePending();

  useEffect(() => {
    let timer: number | undefined;

    function refresh() {
      if (document.visibilityState !== "visible" || pending) return;
      if (document.activeElement?.closest(`${editableField}, .expense-editor`)) return;
      if (document.querySelector(".expense-editor[data-dirty]")) return;
      for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(editableField)) {
        if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
          if (field.value !== field.defaultValue) return;
        }
      }
      router.refresh();
    }

    function startPolling() {
      window.clearInterval(timer);
      if (poll && document.visibilityState === "visible") timer = window.setInterval(refresh, POLL_INTERVAL_MS);
    }

    function onVisibilityChange() {
      startPolling();
      refresh();
    }

    startPolling();
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", refresh);
    };
  }, [pending, poll, router]);

  return null;
}
