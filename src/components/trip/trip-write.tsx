"use client";

/** Write path for trip mutations: serializes edits through one server action, surfaces conflicts as refreshes, and keeps the UI honest about pending state. */

import { useRouter } from "next/navigation";
import { createContext, useContext, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { writeTrip } from "../../app/actions";

type Operation = Parameters<typeof writeTrip>[0];
export type Report = (message: string) => void;

const TripWrites = createContext<ReturnType<typeof useWriteControls> | null>(null);

function useWriteControls() {
  const router = useRouter();
  const [writing, setWriting] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = useRef(false);
  const pending = writing || refreshing;

  return {
    pending,
    begin() {
      if (pending || busy.current) return false;
      busy.current = true;
      setWriting(true);
      return true;
    },
    finish() {
      busy.current = false;
      setWriting(false);
    },
    refresh() {
      startRefresh(() => router.refresh());
    },
  };
}

export function TripWriteProvider({ children }: { children: ReactNode }) {
  return <TripWrites.Provider value={useWriteControls()}>{children}</TripWrites.Provider>;
}

function useTripWrites() {
  const controls = useContext(TripWrites);
  if (!controls) throw new Error("Trip write controls require a TripWriteProvider.");
  return controls;
}

export function useTripWritePending() {
  return useTripWrites().pending;
}

export function useTripWrite(report: Report) {
  const { pending, begin, finish, refresh } = useTripWrites();
  const [error, setError] = useState("");

  async function submit(operation: Operation, form: FormData, onDone?: () => void, onConflict?: () => void) {
    if (!begin()) return;
    report("");
    setError("");
    try {
      const result = await writeTrip(operation, form);
      if (result.ok) {
        if (operation.kind === "leave" || operation.kind === "switch") {
          window.location.assign("/");
          return result;
        }
        refresh();
        onDone?.();
      } else if (result.expired) {
        window.location.assign("/");
      } else if (result.conflict) {
        refresh();
        onConflict?.();
        report(result.message);
      } else {
        setError(result.message);
      }
      return result;
    } catch {
      // Transport failures are retryable, so callers can reuse the same request ID.
      setError("Connection interrupted. Try again.");
      return { ok: false, retryable: true } as const;
    } finally {
      finish();
    }
  }

  return { pending, error, submit };
}

export function WriteForm({
  operation,
  report,
  children,
  className,
  confirmText,
  onDone,
  onConflict,
}: {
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
    if (!pending && (!confirmText || window.confirm(confirmText))) {
      void submit(operation, new FormData(event.currentTarget), onDone, onConflict);
    }
  }
  return (
    <form className={className} onSubmit={handleSubmit}>
      {children(pending)}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
