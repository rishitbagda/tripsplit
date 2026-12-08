"use client";

/** Budget readout and editor: progress against the total and per-category caps, with near/over warnings. */

import { useId, useState } from "react";
import {
  budgetDecimal,
  budgetMoney,
  budgetPace,
  budgetProgress,
  type budgetStatus,
  type TripBudget,
} from "../../lib/money/budget";
import { categories, type TripState } from "../../lib/trip/trip-types";
import { useTripWritePending, WriteForm, type Report } from "../trip/trip-write";

type Progress = ReturnType<typeof budgetStatus>;

function BudgetBar({ label, progress, currency }: { label: string; progress: Progress; currency: string }) {
  if (progress.limit === null) return null;
  const { state, spent, limit, basisPoints, over } = progress;
  const used = basisPoints > 10_000n ? 10_000n : basisPoints;
  const percent = Number(used / 100n);
  const text = `${budgetMoney(spent, currency)} of ${budgetMoney(limit, currency)} spent`;
  return (
    <div className="budget-row" data-state={state}>
      <div className="budget-line">
        <strong className="budget-label">{label}</strong>
        <span className="amount">{text}</span>
      </div>
      <div
        className="budget-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={text}
      >
        <span style={{ width: `${percent}.${String(used % 100n).padStart(2, "0")}%` }} />
      </div>
      {state === "near" && <small className="budget-warning">Nearing the budget</small>}
      {state === "over" && <small className="budget-warning">Over budget by {budgetMoney(over, currency)}</small>}
    </div>
  );
}

export function BudgetReadout({
  budget,
  spend,
  currency,
  dates,
}: {
  budget: TripBudget;
  spend: Parameters<typeof budgetProgress>[1];
  currency: string;
  dates?: { today: string; start: string | null; end: string | null };
}) {
  const progress = budgetProgress(budget, spend);
  const { total } = progress;
  const pace = dates && total.limit !== null ? budgetPace(total.remaining, dates.today, dates.start, dates.end) : null;
  return (
    <div className="budget-readout">
      {total.limit !== null && (
        <div className="budget-total">
          <BudgetBar label="Trip total" progress={total} currency={currency} />
          <div className="budget-line budget-foot">
            <strong className="amount">
              {total.state === "over"
                ? `${budgetMoney(total.over, currency)} over budget`
                : `${budgetMoney(total.remaining, currency)} left`}
            </strong>
            {pace && (
              <span>
                {budgetMoney(pace.perDay, currency)} per day left for {String(pace.days)} remaining{" "}
                {pace.days === 1n ? "day" : "days"}
              </span>
            )}
          </div>
        </div>
      )}
      {progress.categories.length > 0 && (
        <div className="budget-categories">
          {progress.categories.map((row) => (
            <BudgetBar key={row.category} label={row.category} progress={row} currency={currency} />
          ))}
        </div>
      )}
    </div>
  );
}

export function BudgetCard({
  budget,
  trip,
  spend,
  today,
  canEdit,
  report,
}: {
  budget?: TripBudget | null;
  trip: TripState["trip"];
  spend: Parameters<typeof budgetProgress>[1];
  today: string;
  canEdit: boolean;
  report: Report;
}) {
  const [editing, setEditing] = useState(false);
  const pending = useTripWritePending();
  const heading = useId();
  if (budget === undefined || (!budget && !canEdit)) return null;
  const currency = trip.base_currency;
  const unit = currency === "INR" ? "₹" : currency;
  const title = budget || editing ? "Budget" : "Set a trip budget";
  return (
    <section className="glass budget-card" aria-labelledby={heading}>
      <div className="budget-line budget-heading">
        <div>
          <h2 id={heading}>{title}</h2>
          {!budget && !editing && <p className="muted">Track spending against a total or category limits.</p>}
        </div>
        {canEdit && !editing && (
          <button disabled={pending} onClick={() => setEditing(true)}>
            {budget ? "Edit budget" : "Set budget"}
          </button>
        )}
      </div>
      {canEdit && editing ? (
        <>
          <WriteForm
            className="budget-editor stack"
            operation={{ kind: "set-budget" }}
            report={report}
            onDone={() => setEditing(false)}
          >
            {(saving) => (
              <>
                <p className="muted">Leave any amount blank to omit that limit.</p>
                <label>
                  Total budget ({unit})
                  <input
                    name="total"
                    inputMode="decimal"
                    defaultValue={budgetDecimal(budget?.total_minor)}
                    placeholder="0.00"
                  />
                </label>
                <fieldset>
                  <legend>Category limits</legend>
                  <div className="budget-inputs">
                    {categories.map((category) => (
                      <label key={category}>
                        <span>
                          <span className="budget-label">{category}</span> ({unit})
                        </span>
                        <input
                          name={category}
                          inputMode="decimal"
                          placeholder="0.00"
                          defaultValue={budgetDecimal(budget?.category_minor[category])}
                        />
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="actions">
                  <button className="solid" disabled={saving}>
                    {saving ? "Saving…" : "Save budget"}
                  </button>
                  <button type="button" disabled={saving} onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                </div>
              </>
            )}
          </WriteForm>
          {budget && (
            <WriteForm
              operation={{ kind: "set-budget", clear: true }}
              report={report}
              confirmText="Clear this trip budget?"
              onDone={() => setEditing(false)}
            >
              {(saving) => (
                <button type="submit" disabled={saving}>
                  Clear budget
                </button>
              )}
            </WriteForm>
          )}
        </>
      ) : (
        budget && (
          <BudgetReadout
            budget={budget}
            spend={spend}
            currency={currency}
            dates={trip.status === "open" ? { today, start: trip.start_date, end: trip.end_date } : undefined}
          />
        )
      )}
    </section>
  );
}
