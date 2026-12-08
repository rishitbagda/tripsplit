"use client";

/** Expense ledger: day-grouped entries with splits, balances and the category summary; the editor lives in expense-form.tsx. */

import { useEffect, useRef, useState } from "react";
import { budgetSpend } from "../../lib/money/budget";
import { Avatar } from "../ui/avatar";
import { BudgetCard } from "./budget";
import { ExpenseForm } from "./expense-form";
import { categories, dayLabel, money, type Expense, type TripState } from "../../lib/trip/trip-types";
import { useTripWritePending, WriteForm, type Report } from "../trip/trip-write";

const listNames = new Intl.ListFormat("en-IN");

export function Expenses({
  state,
  memberId,
  today,
  photo,
  admin,
  editable,
  report,
}: {
  state: TripState;
  memberId?: string;
  today: string;
  photo?: string;
  admin: boolean;
  editable: boolean;
  report: Report;
}) {
  const { expenses, members } = state;
  const [selection, setSelection] = useState<string>();
  const [form, setForm] = useState<{ expense?: Expense }>();
  const pending = useTripWritePending();
  const names = new Map(members.map((member) => [member.id, member.name]));
  const spend = budgetSpend(expenses);
  const { total, byCategory: totals } = spend;
  const groups = new Map<string, Expense[]>();
  for (const expense of expenses) {
    const group = groups.get(expense.expense_date) ?? [];
    group.push(expense);
    groups.set(expense.expense_date, group);
  }
  const dates = [...groups.keys()].sort((a, b) => b.localeCompare(a));
  const joinsByDate = new Map<string, string[]>();
  for (const { name, joined_date } of members) {
    if (joined_date <= dates[0] && joined_date > dates[dates.length - 1]) {
      joinsByDate.set(joined_date, [...(joinsByDate.get(joined_date) ?? []), name]);
    }
  }
  const joins = [...joinsByDate].sort(([a], [b]) => b.localeCompare(a));
  const breakdown = categories.flatMap((category) => {
    const amount = totals.get(category);
    return amount ? [{ category, amount, percent: (Number(amount) / Number(total)) * 100 }] : [];
  });
  const expenseButtons = useRef(new Map<string, HTMLButtonElement>());
  const addButton = useRef<HTMLButtonElement>(null);

  function dismissForm() {
    setForm(undefined);
  }

  // Restore focus to the ledger when the focused editor closes.
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !form && !pending) {
      (expenseButtons.current.get(selection ?? "") ?? addButton.current)?.focus();
      wasEditing.current = false;
    }
    if (form) wasEditing.current = true;
  }, [form, pending, selection]);

  if (editable && form && memberId) {
    return (
      <ExpenseForm
        state={state}
        expense={form.expense}
        memberId={memberId}
        today={today}
        photo={photo}
        admin={admin}
        report={report}
        dismiss={dismissForm}
      />
    );
  }

  return (
    <div className="stack expense-ledger">
      <BudgetCard
        budget={state.budget}
        trip={state.trip}
        spend={spend}
        today={today}
        canEdit={admin && editable}
        report={report}
      />
      <div className="section-head">
        <div>
          <h2>Expense ledger</h2>
          <p className="ledger-summary">
            {expenses.length} {expenses.length === 1 ? "entry" : "entries"},{" "}
            <span className="amount">{money(total)}</span>
          </p>
        </div>
        {editable && (
          <button ref={addButton} className="solid" disabled={pending} onClick={() => setForm({})}>
            Add expense
          </button>
        )}
      </div>
      {!expenses.length && (
        <div className="glass empty">
          <h3>No expenses yet</h3>
          <p>Every expense you add appears here, grouped by day.</p>
        </div>
      )}
      {!!dates.length && (
        <div className="ledger-entries">
          {dates.map((date, index) => (
            <section aria-label={dayLabel(date)} key={date}>
              {groups.get(date)?.map((expense) => {
                const expanded = selection === expense.id;
                const share = expense.splits.find((split) => split.member_id === memberId);
                return (
                  <div key={expense.id}>
                    <button
                      className="expense-row"
                      ref={(element) => {
                        if (element) expenseButtons.current.set(expense.id, element);
                        else expenseButtons.current.delete(expense.id);
                      }}
                      onClick={() => setSelection(expanded ? undefined : expense.id)}
                      aria-expanded={expanded}
                    >
                      <strong className="ledger-title">{expense.title}</strong>
                      <time className="eyebrow ledger-date" dateTime={date}>
                        {dayLabel(date)}
                      </time>
                      <span className={`ledger-category category-${expense.category}`}>{expense.category}</span>
                      <span className="ledger-payer">{names.get(expense.paid_by_member_id)} paid</span>
                      <span className="eyebrow ledger-split">
                        {expense.split_mode === "equal" ? "EQUAL" : "EXACT"} · {expense.splits.length}
                      </span>
                      <span className="ledger-money">
                        <strong className="amount">{money(expense.amount_minor)}</strong>
                        {memberId && (
                          <small>
                            Your share <span className="amount">{money(share?.share_minor ?? 0)}</span>
                          </small>
                        )}
                      </span>
                    </button>
                    {expanded && (
                      <section className="expense-detail" aria-label="Expense detail">
                        <div className="section-head">
                          <h3>{expense.title}</h3>
                          <button
                            onClick={() => {
                              setSelection(undefined);
                              expenseButtons.current.get(expense.id)?.focus();
                            }}
                          >
                            Done
                          </button>
                        </div>
                        {expense.notes && <p>{expense.notes}</p>}
                        <ul>
                          {expense.splits.map((split) => (
                            <li key={split.member_id}>
                              {names.get(split.member_id)} · <span className="amount">{money(split.share_minor)}</span>
                              {split.included_by_override && <span className="badge">Included by override</span>}
                            </li>
                          ))}
                        </ul>
                        {editable && (
                          <div className="actions">
                            <button disabled={pending} onClick={() => setForm({ expense })}>
                              Edit expense
                            </button>
                            <WriteForm
                              operation={{ kind: "delete-expense", id: expense.id, version: expense.version }}
                              report={report}
                              confirmText="Delete this expense?"
                              onDone={() => setSelection(undefined)}
                            >
                              {(saving) => (
                                <button className="danger" disabled={saving}>
                                  Delete expense
                                </button>
                              )}
                            </WriteForm>
                          </div>
                        )}
                      </section>
                    )}
                  </div>
                );
              })}
              {joins
                .filter(([joined]) => joined <= date && joined > dates[index + 1])
                .map(([joined, people]) => (
                  <p className="join-rule" key={joined}>
                    {listNames.format(people)} joined on {dayLabel(joined)}. Earlier entries count for them only if an
                    admin included them.
                  </p>
                ))}
            </section>
          ))}
        </div>
      )}
      <div className="ledger-insights">
        {!!breakdown.length && (
          <figure className="category-summary">
            <figcaption className="eyebrow">Where the money went</figcaption>
            <div className="category-track" aria-hidden>
              {breakdown.map(({ category, percent }) => (
                <span key={category} className={`category-${category}`} style={{ flexGrow: percent }} />
              ))}
            </div>
            <ul>
              {breakdown.map(({ category, amount, percent }) => (
                <li key={category}>
                  <span className={`ledger-category category-${category}`}>{category}</span>{" "}
                  <span className="amount">{money(amount)}</span> · {percent.toFixed(1)}%
                </li>
              ))}
            </ul>
          </figure>
        )}
        <figure className="balance-summary">
          <figcaption className="eyebrow">Running balances</figcaption>
          <ul>
            {members.map((member) => {
              const net = state.net_balances[member.id] ?? 0;
              return (
                <li key={member.id}>
                  <Avatar name={member.name} />
                  <span className="balance-name">{member.name}</span>
                  <span className={`balance-state ${net > 0 ? "owed" : net < 0 ? "owes" : "even"}`}>
                    {net > 0 ? "is owed" : net < 0 ? "owes" : "settled"}
                  </span>
                  <strong className="amount">{money(Math.abs(net))}</strong>
                </li>
              );
            })}
          </ul>
        </figure>
      </div>
    </div>
  );
}
