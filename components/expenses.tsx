"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { suggestParticipants } from "../app/actions";
import { splitEqual } from "../lib/money";
import { categories, dayLabel, decimal, money, paise, validDay, type Expense, type TripState } from "../lib/trip-types";
import { useTripWrite, WriteForm, type Report } from "./trip-write";

function ExpenseForm({ state, expense, memberId, today, admin, report, dismiss }: {
  state: TripState; expense?: Expense; memberId: string; today: string; admin: boolean; report: Report; dismiss: () => void;
}) {
  const { trip, members } = state;
  const defaultDate = trip.start_date && today < trip.start_date ? trip.start_date :
    trip.end_date && today > trip.end_date ? trip.end_date : today;
  const [date, setDate] = useState(expense?.expense_date ?? defaultDate);
  const [amount, setAmount] = useState(expense ? decimal(expense.amount_minor) : "");
  const [mode, setMode] = useState(expense ? expense.split_mode ?? "exact" : "equal");
  const [selected, setSelected] = useState<string[]>([]);
  const [suggestion, setSuggestion] = useState<{ date: string; ids: string[] }>();
  const [suggestionError, setSuggestionError] = useState("");
  const [suggestionAttempt, setSuggestionAttempt] = useState(0);
  const [shares, setShares] = useState<Record<string, string>>(() =>
    Object.fromEntries(expense?.splits.map((split) => [split.member_id, decimal(split.share_minor)]) ?? []));
  const preserved = useRef(expense);
  const retry = useRef<{ fingerprint: string; id: string } | undefined>(undefined);
  const { pending, error, submit } = useTripWrite(report);
  const inRange = validDay(date) && (!trip.start_date || date >= trip.start_date) && (!trip.end_date || date <= trip.end_date);

  useEffect(() => {
    if (!inRange) return;
    let active = true;
    setSuggestionError("");
    void suggestParticipants(date).then((result) => {
      if (!active) return;
      if ("message" in result) {
        setSuggestionError(result.message);
        return;
      }
      const existing = preserved.current;
      setSuggestion({ date, ids: result.ids });
      setSelected(existing?.expense_date === date
        ? existing.splits.map(({ member_id }) => member_id).filter((id) => admin || result.ids.includes(id))
        : result.ids);
      preserved.current = undefined;
    }).catch(() => {
      if (active) setSuggestionError("Could not load participants. Try again.");
    });
    return () => { active = false; };
  }, [admin, date, inRange, suggestionAttempt]);

  function changeDate(nextDate: string) {
    setSuggestion(undefined);
    setSelected([]);
    setDate(nextDate);
  }

  function toggle(id: string) {
    setSelected((previous) => previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]);
  }

  const minor = paise(amount);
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
    const result = await submit({ kind: "save-expense", expense: expense && { id: expense.id, version: expense.version } }, form, dismiss, dismiss);
    if (result && (result.ok || !result.retryable)) retry.current = undefined;
  }

  return <form className="glass form-card expense-form" onSubmit={save}>
    <h3 className="display">{expense ? "Edit expense" : "Add expense"}</h3>
    <label>Title<input name="title" defaultValue={expense?.title} required /></label>
    <div className="field-pair">
      <label>Amount (₹)<input name="amount" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label>
      <label>Expense date<input name="expense_date" type="date" value={date} min={trip.start_date ?? undefined} max={trip.end_date ?? undefined} onChange={(event) => changeDate(event.target.value)} required /></label>
    </div>
    {amount && minor <= 0 && <p className="error">Enter a positive amount with up to two decimal places.</p>}
    <fieldset><legend>Category</legend><div className="chips">
      {categories.map((category) => <label className="choice" key={category}>
        <input type="radio" name="category" value={category} defaultChecked={category === (expense?.category ?? "food")} />
        <span>{category}</span>
      </label>)}
    </div></fieldset>
    <label>Paid by<select name="paid_by" defaultValue={expense?.paid_by_member_id ?? memberId} required>
      {members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
    </select></label>
    <fieldset><legend>Split method</legend><div className="chips">
      <label className="choice"><input type="radio" name="split_mode" value="equal" checked={mode === "equal"} onChange={() => setMode("equal")} /><span>Split equally</span></label>
      <label className="choice"><input type="radio" name="split_mode" value="exact" checked={mode === "exact"} onChange={() => setMode("exact")} /><span>Exact amounts</span></label>
    </div></fieldset>
    <fieldset className="stack"><legend>Participants</legend>
      <p className="muted">Eligibility uses each member’s joined and left dates.</p>
      {!ready && !suggestionError && <p className="muted">{inRange ? "Loading participants…" : "Choose a date within this trip."}</p>}
      {suggestionError && <div><p className="error" role="alert">{suggestionError}</p>
        <button type="button" onClick={() => setSuggestionAttempt((attempt) => attempt + 1)}>Retry suggestions</button></div>}
      {ready && members.map(({ id, name, joined_date, left_date }) => {
        const eligible = suggestion.ids.includes(id);
        const checked = ids.includes(id);
        return <div className="participant" key={id}>
          <div>
            {eligible ? <label className="check"><input type="checkbox" name="participant_ids" value={id} checked={checked} onChange={() => toggle(id)} />{name}</label> : <>
              <span>{name}</span> <small className="muted">Ineligible · {date < joined_date ? `joined ${dayLabel(joined_date)}` : `left ${left_date ? dayLabel(left_date) : "the trip"}`}</small>
              {admin && <label className="check override"><input type="checkbox" name="participant_ids" value={id} checked={checked} onChange={() => toggle(id)} />Include anyway</label>}
            </>}
          </div>
          {checked && mode === "exact" && <label className="share-input"><span>Share for {name} (₹)</span>
            <input name={`share-${id}`} value={shares[id] ?? ""} onChange={(event) => setShares({ ...shares, [id]: event.target.value })} inputMode="decimal" required />
          </label>}
          {checked && id in preview && <span className="amount">{money(preview[id])}</span>}
        </div>;
      })}
    </fieldset>
    {mode === "exact" ? <p className="glass allocation" aria-live="polite">
      {money(allocated)} of {money(Math.max(0, minor))} allocated
      {delta !== 0n && <> · {money(delta < 0n ? -delta : delta)} {delta < 0n ? "over" : "remaining"}</>}
      {exact.some((share) => share < 0) && <> · Enter every share in exact paise.</>}
    </p> : <p className="muted">Equal shares are a preview. The trip ledger calculates the final shares in paise.</p>}
    <label>Notes<textarea name="notes" defaultValue={expense?.notes ?? ""} /></label>
    <label className="check"><input type="checkbox" name="is_fixed" defaultChecked={expense?.is_fixed} />Fixed expense</label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button type="submit" className="solid" disabled={!canSubmit || pending}>{pending ? "Saving…" : "Save expense"}</button>
      <button type="button" onClick={dismiss}>Cancel</button></div>
  </form>;
}

export function Expenses({ state, memberId, today, admin, editable, report }: {
  state: TripState; memberId?: string; today: string; admin: boolean; editable: boolean; report: Report;
}) {
  const { expenses, members } = state;
  const [selection, setSelection] = useState<string>();
  const [form, setForm] = useState<{ expense?: Expense }>();
  const names = new Map(members.map((member) => [member.id, member.name]));
  const active = expenses.find((expense) => expense.id === selection);
  const groups = new Map<string, Expense[]>();
  for (const expense of expenses) {
    const group = groups.get(expense.expense_date) ?? [];
    group.push(expense);
    groups.set(expense.expense_date, group);
  }

  const dismissForm = () => setForm(undefined);
  return <div className="stack">
    <div className="section-head">
      <h2>Expenses</h2>
      {editable && !form && <button className="solid" onClick={() => setForm({})}>Add expense</button>}
    </div>
    {editable && form && memberId && <ExpenseForm state={state} expense={form.expense} memberId={memberId} today={today} admin={admin} report={report} dismiss={dismissForm} />}
    {active && !form && <section className="glass expense-detail" aria-label="Expense detail">
      <div className="section-head"><h3>{active.title}</h3><button onClick={() => setSelection(undefined)}>Done</button></div>
      <p>{dayLabel(active.expense_date)} · Paid by {names.get(active.paid_by_member_id)} · <strong className="amount">{money(active.amount_minor)}</strong></p>
      {active.notes && <p>{active.notes}</p>}
      <ul>{active.splits.map((split) => <li key={split.member_id}>
        {names.get(split.member_id)} · <span className="amount">{money(split.share_minor)}</span>
        {split.included_by_override && <span className="badge">Included by override</span>}
      </li>)}</ul>
      {editable && <div className="actions">
        <button onClick={() => setForm({ expense: active })}>Edit expense</button>
        <WriteForm operation={{ kind: "delete-expense", id: active.id, version: active.version }} report={report} confirmText="Delete this expense?" onDone={() => setSelection(undefined)}>
          {(pending) => <button className="danger" disabled={pending}>Delete expense</button>}
        </WriteForm>
      </div>}
    </section>}
    {!expenses.length && <div className="glass empty"><h3>No expenses yet</h3><p>Every expense you add appears here, grouped by day.</p></div>}
    {Array.from(groups).reverse().map(([date, entries]) => <section className="expense-group" key={date}>
      <h3 className="day-rule eyebrow">{dayLabel(date)}</h3>
      {entries.map((expense) => {
        const share = expense.splits.find((split) => split.member_id === memberId);
        return <button key={expense.id} className={`expense-row ${expense.category}`} onClick={() => setSelection(expense.id)} aria-expanded={selection === expense.id && !form}>
          <span><strong>{expense.title}</strong><span className="expense-meta"><span className="badge">{expense.category}</span> {names.get(expense.paid_by_member_id)} paid</span></span>
          <span><strong className="amount">{money(expense.amount_minor)}</strong>
            {memberId && <small className="muted">Your share <span className="amount">{money(share?.share_minor ?? 0)}</span></small>}
          </span>
        </button>;
      })}
    </section>)}
  </div>;
}
