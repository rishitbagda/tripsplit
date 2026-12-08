"use client";

/** Recap link sharing: reveals the read-only recap URL for a closed trip and copies it to the clipboard. */

import { useState, useTransition } from "react";
import { updateRecapShare } from "../../app/recap-share-actions";

export function RecapShare({ token }: { token: string | null }) {
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState("");
  const link = token ? `/recap/${token}` : null;

  function update(operation: "enable" | "disable") {
    setNotice("");
    startTransition(async () => {
      try {
        await updateRecapShare(operation);
      } catch {
        // Keep the current share controls available so the admin can retry.
        setNotice("Could not update the recap link. Try again.");
      }
    });
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(new URL(url, window.location.origin).href);
      setNotice("Recap link copied.");
    } catch {
      // The displayed recap address can still be copied manually.
      setNotice("Copy the recap link from its address.");
    }
  }

  return (
    <section className="glass form-card recap-share" aria-labelledby="recap-share-title">
      <h3 id="recap-share-title">Share recap</h3>
      <p className="muted">
        {link
          ? "Anyone with this link can view the trip recap, including the full spend history (expense titles, who paid, amounts and splits)."
          : "Sharing is off. Turn it on to create a public, read-only link."}
      </p>
      {link ? (
        <>
          <a href={link} target="_blank" rel="noopener noreferrer">
            {link}
          </a>
          <div className="actions">
            <button type="button" onClick={() => copy(link)}>
              Copy
            </button>
            <button type="button" disabled={pending} onClick={() => update("enable")}>
              Regenerate link
            </button>
            <button type="button" disabled={pending} onClick={() => update("disable")}>
              Turn off sharing
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="solid" disabled={pending} onClick={() => update("enable")}>
          Share trip recap
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
