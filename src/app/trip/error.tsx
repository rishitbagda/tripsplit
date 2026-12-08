"use client";

import Link from "next/link";

export default function TripError({ reset }: { reset: () => void }) {
  return (
    <main className="grid min-h-screen place-items-center p-5">
      <div className="glass form-card">
        <h1 className="display">Could not load your trip</h1>
        <p>The trip service may be temporarily unavailable.</p>
        <div className="actions">
          <button className="solid" onClick={() => reset()}>
            Try again
          </button>
          <Link href="/">TripSplit home</Link>
        </div>
      </div>
    </main>
  );
}
