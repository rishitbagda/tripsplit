"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { writeTrip } from "../app/actions";

type Operation = Parameters<typeof writeTrip>[0];
export type Report = (message: string) => void;

export function useTripWrite(report: Report) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);

  async function submit(operation: Operation, form: FormData, onDone?: () => void, onConflict?: () => void) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    report("");
    setError("");
    try {
      const result = await writeTrip(operation, form);
      if (result.ok) {
        if (operation.kind === "leave" || operation.kind === "switch") {
          window.location.assign("/");
          return result;
        }
        router.refresh();
        onDone?.();
      } else if (result.expired) {
        window.location.assign("/");
      } else if (result.conflict) {
        router.refresh();
        onConflict?.();
        report(result.message);
      } else {
        setError(result.message);
      }
      return result;
    } catch {
      setError("Connection interrupted. Try again.");
      return { ok: false, retryable: true } as const;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return { pending, error, submit };
}

export function WriteForm({ operation, report, children, className, confirmText, onDone, onConflict }: {
  operation: Operation;
  report: Report;
  children: (pending: boolean) => React.ReactNode;
  className?: string;
  confirmText?: string;
  onDone?: () => void;
  onConflict?: () => void;
}) {
  const { pending, error, submit } = useTripWrite(report);
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmText || window.confirm(confirmText)) {
      void submit(operation, new FormData(event.currentTarget), onDone, onConflict);
    }
  }
  return <form className={className} onSubmit={handleSubmit}>
    {children(pending)}
    {error && <p className="error" role="alert">{error}</p>}
  </form>;
}
