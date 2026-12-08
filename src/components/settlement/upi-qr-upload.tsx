"use client";

/** Scan a member's UPI QR image to capture their payment handle, with typed-entry fallback. */

import { useEffect, useRef, useState, type ChangeEvent, type RefObject } from "react";
import { parseUpiQr } from "../../lib/money/upi";
import { useTripWrite, useTripWritePending, type Report } from "../trip/trip-write";

const fallback = "Couldn't find a UPI ID in this image. You can type it instead.";

async function decodeQr(file: File) {
  const { default: jsQR } = await import("jsqr");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const qr = jsQR(pixels.data, pixels.width, pixels.height);
    return qr && parseUpiQr(qr.data);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function UpiQrUpload({
  report,
  typedInput,
}: {
  report: Report;
  typedInput: RefObject<HTMLInputElement | null>;
}) {
  const pending = useTripWritePending();
  const [available, setAvailable] = useState(false);
  const [decoding, setDecoding] = useState(false);
  const [message, setMessage] = useState("");
  const [candidate, setCandidate] = useState<ReturnType<typeof parseUpiQr>>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setAvailable(
      typeof Image.prototype.decode === "function" &&
        typeof URL.createObjectURL === "function" &&
        !!document.createElement("canvas").getContext("2d"),
    );
  }, []);

  async function scan(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setCandidate(null);
    setMessage("");
    if (file.size > 10_000_000) {
      setMessage("Choose an image that is 10 MB or smaller.");
      return;
    }
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setMessage("Choose a PNG, JPEG or WebP image.");
      return;
    }

    setDecoding(true);
    try {
      const decoded = await decodeQr(file);
      if (decoded) {
        setCandidate(decoded);
        return;
      }
    } catch {
      // A failed image or an unavailable decoder leaves the manual field usable.
    } finally {
      setDecoding(false);
    }
    setMessage(fallback);
    typedInput.current?.focus();
  }

  if (!available) return null;
  return (
    <div className="upi-upload">
      <div className="upi-upload-row">
        <label className="button upi-picker">
          Upload your UPI QR
          <input
            ref={picker}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-describedby="upi-image-privacy"
            disabled={pending || decoding}
            onChange={(event) => void scan(event)}
          />
        </label>
        <p id="upi-image-privacy" className="muted">
          The image stays on your device.
        </p>
      </div>
      {decoding && <p role="status">Reading QR code…</p>}
      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
      {candidate && (
        <UpiQrConfirmation
          candidate={candidate}
          report={report}
          onSaved={() => setCandidate(null)}
          onCancel={() => {
            setCandidate(null);
            picker.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function UpiQrConfirmation({
  candidate,
  report,
  onSaved,
  onCancel,
}: {
  candidate: NonNullable<ReturnType<typeof parseUpiQr>>;
  report: Report;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { pending, error, submit } = useTripWrite(report);
  const prompt = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    prompt.current?.focus();
  }, []);

  function confirm() {
    const form = new FormData();
    form.set("upi_id", candidate.vpa);
    void submit({ kind: "set-upi" }, form, () => {
      onSaved();
      report("UPI ID updated.");
    });
  }

  return (
    <div className="upi-confirm" role="group" aria-labelledby="upi-confirm-question">
      <p id="upi-confirm-question" ref={prompt} tabIndex={-1}>
        Use <strong>{candidate.vpa}</strong> as your UPI ID?
      </p>
      {candidate.name && (
        <p className="muted">
          Name on QR · <bdi>{candidate.name.slice(0, 120)}</bdi>
        </p>
      )}
      <div className="actions">
        <button type="button" className="solid" disabled={pending} onClick={confirm}>
          {pending ? "Saving…" : "Confirm"}
        </button>
        <button type="button" disabled={pending} onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
