"use client";

/** Landing flow: create a trip or join one with a 12-character code. The only screen a signed-out visitor sees. */

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { enterTrip } from "../../app/actions";
import { udaipur } from "../../lib/route/stop-photos";

function EntryForm({ create = false, code = "" }: { create?: boolean; code?: string }) {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [via, setVia] = useState<number[]>([]);
  const [nextId, setNextId] = useState(0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setMessage("");
    try {
      const result = await enterTrip(create ? "create" : "join", form);
      if (result.ok) {
        window.location.assign("/trip");
        return;
      }
      setMessage(result.message);
    } catch {
      // Keep the entry form available when the request loses its connection.
      setMessage("Connection interrupted. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="glass form-card" onSubmit={submit} onInvalid={() => setMessage("Complete all required fields.")}>
      <h2>{create ? "Create a trip" : "Join a trip"}</h2>
      {create ? (
        <>
          <label>
            Trip name
            <input name="name" placeholder="Rajasthan road trip" required />
          </label>
          <div className="field-pair">
            <label>
              Origin
              <input name="origin" required />
            </label>
            <label>
              Destination
              <input name="destination" required />
            </label>
          </div>
          <div className="via-cities">
            {via.map((id, index) => (
              <div className="via-row" key={id}>
                <label>
                  Stop {index + 1}
                  <input name="via" maxLength={80} placeholder="City between origin and destination" />
                </label>
                <button
                  type="button"
                  className="ghost"
                  aria-label={`Remove city ${index + 1}`}
                  onClick={() => setVia(via.filter((item) => item !== id))}
                >
                  Remove
                </button>
              </div>
            ))}
            {via.length < 8 && (
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setVia([...via, nextId]);
                  setNextId(nextId + 1);
                }}
              >
                + Add a city on the way
              </button>
            )}
          </div>
          <div className="field-pair">
            <label>
              Start date
              <input type="date" name="start_date" required />
            </label>
            <label>
              End date
              <input type="date" name="end_date" required />
            </label>
          </div>
          <label>
            Currency
            <select name="base_currency" defaultValue="INR">
              <option value="INR">INR (₹)</option>
            </select>
          </label>
        </>
      ) : (
        <label>
          Trip code
          <input
            name="join_code"
            defaultValue={code}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </label>
      )}
      <label>
        Your name
        <input name={create ? "admin_name" : "display_name"} autoComplete="off" required />
      </label>
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      <button className="solid" disabled={pending}>
        {pending ? "Working…" : create ? "Create trip" : "Join"}
      </button>
    </form>
  );
}

export function Entry({ code }: { code?: string }) {
  const viaInvite = code !== undefined;
  return (
    <main className="entry" style={{ "--photo": `url("${udaipur.src}")` } as React.CSSProperties}>
      <div className="entry-inner">
        <header>
          <Link href="/" className="eyebrow">
            TripSplit
          </Link>
          <h1>
            {viaInvite ? (
              <>
                Join the <em>journey</em>
              </>
            ) : (
              <>
                Share the trip.
                <br />
                <em>Split the spend.</em>
              </>
            )}
          </h1>
          <p>
            {viaInvite
              ? "Enter your name to join the group."
              : "Plan your route together and keep track of who paid for what, down to the paisa."}
          </p>
          {viaInvite ? (
            <Link href="/">Back to TripSplit</Link>
          ) : (
            <Link className="button ghost" href="/demo">
              View the demo trip <span aria-hidden>↗</span>
            </Link>
          )}
        </header>
        <div className="entry-forms">
          {!viaInvite && <EntryForm create />}
          <EntryForm code={code} />
        </div>
      </div>
    </main>
  );
}
