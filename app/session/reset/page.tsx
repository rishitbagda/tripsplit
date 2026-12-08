"use client";

import { useEffect, useRef, useState } from "react";
import { resetInvalidSession } from "../../actions";

export default function ResetSessionPage() {
  const started = useRef(false);
  const [error, setError] = useState(false);

  async function reset() {
    setError(false);
    try {
      window.location.replace(await resetInvalidSession());
    } catch {
      // Keep the recovery page open so the user can retry the session reset.
      setError(true);
    }
  }

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void reset();
    }
  }, []);

  return (
    <main className="grid min-h-screen place-items-center p-5">
      <div className="glass form-card">
        {error ? (
          <>
            <p role="alert">Could not check your trip session.</p>
            <button onClick={reset}>Try again</button>
          </>
        ) : (
          <p role="status">Checking your trip session…</p>
        )}
      </div>
    </main>
  );
}
