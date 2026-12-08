"use client";

/** Expense editor: quick add or edit with equal or exact splits, per-person include lists and a live budget warning. */

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { suggestParticipants } from "../../app/actions";
import { budgetMoney, projectedBudgetWarning } from "../../lib/money/budget";
import { Avatar } from "../ui/avatar";
import { splitEqual } from "../../lib/money/money";
import {
  categories,
  dayLabel,
  decimal,
  money,
  paise,
  validDay,
  type Expense,
  type TripState,
} from "../../lib/trip/trip-types";
import { useTripWrite, type Report } from "../trip/trip-write";

export function ExpenseForm({
  state,
  expense,
  memberId,
  today,
  photo,
  admin,
  report,
  dismiss,
}: {
  state: TripState;
  expense?: Expense;
  memberId: string;
  today: string;
  photo?: string;
  admin: boolean;
  report: Report;
  dismiss: () => void;
}) {
  const { trip, members } = state;
  const heading = useRef<HTMLHeadingElement>(null);
  const [dirty, setDirty] = useState(false);
  const firstJoin = members.reduce(
    (earliest, member) => (member.joined_date < earliest ? member.joined_date : earliest),
    members[0]?.joined_date ?? "",
  );
  const hasLateJoiner = members.some((member) => member.joined_date > (trip.start_date ?? firstJoin));
  const defaultDate =
    trip.start_date && today < trip.start_date
      ? trip.start_date
      : trip.end_date && today > trip.end_date
        ? trip.end_date
        : today;
  const [date, setDate] = useState(expense?.expense_date ?? defaultDate);
  const [amount, setAmount] = useState(expense ? decimal(expense.amount_minor) : "");
  const [category, setCategory] = useState(expense?.category ?? "food");
  const [mode, setMode] = useState(expense ? (expense.split_mode ?? "exact") : "equal");
  const [selected, setSelected] = useState<string[]>([]);
  const [suggestion, setSuggestion] = useState<{ date: string; ids: string[] }>();
  const [suggestionError, setSuggestionError] = useState("");
  const [suggestionAttempt, setSuggestionAttempt] = useState(0);
  const [shares, setShares] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      expense?.split_mode === "equal"
        ? []
        : (expense?.splits.map((split) => [split.member_id, decimal(split.share_minor)]) ?? []),
    ),
  );
  const preserved = useRef(expense);
  const retry = useRef<{ fingerprint: string; id: string } | undefined>(undefined);
  const { pending, error, submit } = useTripWrite(report);
  const inRange =
    validDay(date) && (!trip.start_date || date >= trip.start_date) && (!trip.end_date || date <= trip.end_date);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  useEffect(() => {
    if (!inRange) return;
    let active = true;
    setSuggestionError("");
    void suggestParticipants(date)
      .then((result) => {
        if (!active) return;
        if ("message" in result) {
          setSuggestionError(result.message);
          return;
        }
        const existing = preserved.current;
        setSuggestion({ date, ids: result.ids });
        setSelected(
          existing?.expense_date === date
            ? existing.splits.map(({ member_id }) => member_id).filter((id) => admin || result.ids.includes(id))
            : result.ids,
        );
        preserved.current = undefined;
      })
      .catch(() => {
        if (active) setSuggestionError("Could not load participants. Try again.");
      });
    return () => {
      active = false;
    };
  }, [admin, date, inRange, suggestionAttempt]);

  function changeDate(nextDate: string) {
    setSuggestion(undefined);
    setSelected([]);
    setDate(nextDate);
  }

  function toggle(id: string) {
    setSelected((previous) => (previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]));
  }

  const minor = paise(amount);
  const budget = !expense && state.budget;
  const warning = budget && projectedBudgetWarning(budget, state.expenses, category, minor);
  const warningText =
    warning && warning.state === "over"
      ? `This will take you ${budgetMoney(warning.over, trip.base_currency)} over ${"category" in warning ? `the ${warning.category} budget` : "budget"}`
      : "Nearing the budget";
  const ready = suggestion?.date === date && inRange && !suggestionError;
  const ids = ready ? selected : [];
  const exact = ids.map((id) => paise(shares[id] ?? ""));
  const allocated = exact.reduce((sum, share) => sum + BigInt(Math.max(share, 0)), 0n);
  const delta = BigInt(Math.max(0, minor)) - allocated;
  const exactValid = exact.every((share) => share >= 0) && delta === 0n;
  const canSubmit = ready && ids.length > 0 && minor > 0 && (mode === "equal" || exactValid);
  const preview = mode === "equal" && minor > 0 && ids.length ? splitEqual(minor, ids) : {};

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || pending) return;
    const form = new FormData(event.currentTarget);
    const fingerprint = JSON.stringify(Array.from(form.entries()));
    const id = retry.current?.fingerprint === fingerprint ? retry.current.id : crypto.randomUUID();
    retry.current = { fingerprint, id };
    form.set("request_id", id);
    const result = await submit(
      { kind: "save-expense", expense: expense && { id: expense.id, version: expense.version } },
      form,
      dismiss,
      dismiss,
    );
    if (result && (result.ok || !result.retryable)) retry.current = undefined;
  }

  return (
    <section className="expense-editor" data-dirty={dirty || undefined} aria-labelledby="expense-editor-heading">
      <header
        className="expense-editor-intro"
        style={photo ? ({ "--photo": `url("${photo}")` } as CSSProperties) : undefined}
      >
        <p className="eyebrow">
          {expense ? "Edit expense" : "New expense"} · {trip.name}
        </p>
        <h2 id="expense-editor-heading" tabIndex={-1} ref={heading}>
          Log the <em>damage.</em>
        </h2>
        <p>Record what you spent, who paid, and who shared it.</p>
        {budget && (
          <div className="budget-preview" role="status">
            {warning && (
              <span className="budget-badge" data-state={warning.state}>
                {warningText}
              </span>
            )}
          </div>
        )}
        {hasLateJoiner && (
          <p className="muted">Members who joined later are suggested for entries dated from their join date.</p>
        )}
      </header>
      <form className="glass form-card expense-form" onChange={() => setDirty(true)} onSubmit={save}>
        <div className="expense-fields">
          <label>
            Title
            <input name="title" defaultValue={expense?.title} required />
          </label>
          <label className="expense-amount">
            Amount
            <span className="amount-entry">
              <span aria-hidden>₹</span>
              <input
                name="amount"
                aria-label="Amount (₹)"
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                required
              />
            </span>
          </label>
          {amount && minor <= 0 && <p className="error">Enter a positive amount with up to two decimal places.</p>}
          <fieldset>
            <legend>Category</legend>
            <div className="chips">
              {categories.map((item) => (
                <label className="choice" key={item}>
                  <input
                    type="radio"
                    name="category"
                    value={item}
                    checked={item === category}
                    onChange={() => setCategory(item)}
                  />
                  <span>{item}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label>
            Expense date
            <input
              name="expense_date"
              type="date"
              value={date}
              min={trip.start_date ?? undefined}
              max={trip.end_date ?? undefined}
              onChange={(event) => changeDate(event.target.value)}
              required
            />
          </label>
          <fieldset>
            <legend>Paid by</legend>
            <div className="chips">
              {members.map((member) => (
                <label className="choice" key={member.id}>
                  <input
                    type="radio"
                    name="paid_by"
                    value={member.id}
                    defaultChecked={member.id === (expense?.paid_by_member_id ?? memberId)}
                    required
                  />
                  <span className="payer-chip">
                    <Avatar name={member.name} />
                    {member.name}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <label>
            Notes
            <textarea name="notes" defaultValue={expense?.notes ?? ""} />
          </label>
          <label className="check">
            <input type="checkbox" name="is_fixed" defaultChecked={expense?.is_fixed} />
            Fixed expense
          </label>
        </div>
        <div className="expense-fields expense-split-fields">
          <fieldset>
            <legend>Split method</legend>
            <div className="split-switch">
              <label className="choice">
                <input
                  type="radio"
                  name="split_mode"
                  value="equal"
                  checked={mode === "equal"}
                  onChange={() => setMode("equal")}
                />
                <span>Equal</span>
              </label>
              <label className="choice">
                <input
                  type="radio"
                  name="split_mode"
                  value="exact"
                  checked={mode === "exact"}
                  onChange={() => setMode("exact")}
                />
                <span>Exact amounts</span>
              </label>
            </div>
          </fieldset>
          <fieldset className="stack">
            <legend>Participants</legend>
            {!ready && !suggestionError && (
              <p className="muted">{inRange ? "Loading participants…" : "Choose a date within this trip."}</p>
            )}
            {suggestionError && (
              <div>
                <p className="error" role="alert">
                  {suggestionError}
                </p>
                <button type="button" onClick={() => setSuggestionAttempt((attempt) => attempt + 1)}>
                  Retry suggestions
                </button>
              </div>
            )}
            {ready &&
              members.map(({ id, name, joined_date, left_date }) => {
                const eligible = suggestion.ids.includes(id);
                const checked = ids.includes(id);
                return (
                  <div className="participant" key={id}>
                    <div>
                      {eligible ? (
                        <label className="check">
                          <input
                            type="checkbox"
                            name="participant_ids"
                            value={id}
                            checked={checked}
                            onChange={() => toggle(id)}
                          />
                          <Avatar name={name} />
                          {name}
                        </label>
                      ) : (
                        <>
                          <span className="participant-name">
                            <Avatar name={name} />
                            {name}
                          </span>{" "}
                          <small className="muted">
                            Ineligible ·{" "}
                            {date < joined_date
                              ? `joined ${dayLabel(joined_date)}`
                              : `left ${left_date ? dayLabel(left_date) : "the trip"}`}
                          </small>
                          {admin && (
                            <label className="check override">
                              <input
                                type="checkbox"
                                name="participant_ids"
                                value={id}
                                checked={checked}
                                onChange={() => toggle(id)}
                              />
                              Include anyway
                            </label>
                          )}
                        </>
                      )}
                    </div>
                    {checked && mode === "exact" && (
                      <label className="share-input">
                        <span>Share for {name} (₹)</span>
                        <input
                          name={`share-${id}`}
                          value={shares[id] ?? ""}
                          onChange={(event) => setShares({ ...shares, [id]: event.target.value })}
                          inputMode="decimal"
                          required
                        />
                      </label>
                    )}
                    {checked && id in preview && <span className="amount">{money(preview[id])}</span>}
                  </div>
                );
              })}
          </fieldset>
          {mode === "exact" && (
            <div className="glass allocation" aria-live="polite">
              {delta !== 0n && (
                <strong className="negative">
                  {delta > 0n ? `${money(delta)} still to assign` : `${money(-delta)} over`}
                </strong>
              )}
              <span>
                {money(allocated)} of {money(Math.max(0, minor))}
              </span>
              {exact.some((share) => share < 0) && <small>Enter every share in exact paise.</small>}
            </div>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="submit" className="solid" disabled={!canSubmit || pending}>
              {pending ? "Saving…" : "Save expense"}
            </button>
            <button type="button" onClick={dismiss}>
              Cancel
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
