/** Trip analysis tab: totals, per-person spend, category and day-wise charts, and the settlement plan. Read-only over the trip's stored close analysis. */

import { budgetSpend } from "../../lib/money/budget";
import { BudgetReadout } from "../expenses/budget";
import { useRef, useState, type FormEvent } from "react";
import { settlementProgress, type Transfer } from "../../lib/money/money";
import {
  dayLabel,
  decimal,
  money,
  paise,
  type Analysis,
  type Member,
  type SettlementPayment,
  type TripState,
} from "../../lib/trip/trip-types";
import { upiPayLink } from "../../lib/money/upi";
import { useTripWrite, WriteForm, type Report } from "./trip-write";
import { UpiPayment } from "../settlement/upi-payment";

type PaymentView = {
  payments: SettlementPayment[];
  upi?: { trip: string; ids: Record<string, string> };
  members: Member[];
  actorId: string;
  admin: boolean;
  timeZone: string;
  report: Report;
};

function RecordPayment({ transfer, remaining, report }: { transfer: Transfer; remaining: bigint; report: Report }) {
  const [editing, setEditing] = useState(false);
  const retry = useRef<{ amount: number; id: string }>(undefined);
  const { submit, pending, error } = useTripWrite(report);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const amount = paise(String(form.get("amount") ?? ""));
    const id = retry.current?.amount === amount ? retry.current.id : crypto.randomUUID();
    retry.current = { amount, id };
    form.set("request_id", id);
    const result = await submit({ kind: "record-payment", from: transfer.from, to: transfer.to }, form, () =>
      setEditing(false),
    );
    if (result && (result.ok || !result.retryable)) retry.current = undefined;
  }

  if (!editing)
    return (
      <button type="button" disabled={pending} onClick={() => setEditing(true)}>
        Mark paid
      </button>
    );
  return (
    <form className="payment-form" onSubmit={save}>
      <label>
        Payment amount (₹)
        <input
          name="amount"
          inputMode="decimal"
          defaultValue={decimal(Number(remaining))}
          disabled={pending}
          required
        />
      </label>
      <div className="actions">
        <button className="solid" disabled={pending}>
          {pending ? "Saving…" : "Record payment"}
        </button>
        <button type="button" disabled={pending} onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function PaymentHistory({ view, names }: { view: PaymentView; names: Map<string, string> }) {
  const dateTime = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: view.timeZone,
  });
  return (
    <section className="glass settlement" aria-labelledby="payment-history-heading">
      <h3 id="payment-history-heading">Payment history</h3>
      {view.payments.length ? (
        <ul>
          {view.payments.map((payment) => (
            <li className="payment-row" key={payment.id}>
              <div>
                <strong>
                  {names.get(payment.from_member_id)} <span className="accent">→</span>{" "}
                  {names.get(payment.to_member_id)}
                </strong>
                <p className="muted">
                  Recorded by {names.get(payment.recorded_by_member_id)} ·{" "}
                  <time dateTime={payment.created_at}>{dateTime.format(new Date(payment.created_at))}</time>
                </p>
                {payment.voided_at && (
                  <p className="muted">
                    Voided by {names.get(payment.voided_by_member_id ?? "")} ·{" "}
                    <time dateTime={payment.voided_at}>{dateTime.format(new Date(payment.voided_at))}</time>
                  </p>
                )}
              </div>
              <div className="payment-values">
                <strong className="amount">{money(payment.amount_minor)}</strong>
                <span className="payment-status">{payment.voided_at ? "Voided" : "Recorded"}</span>
              </div>
              {!payment.voided_at && (view.admin || view.actorId === payment.recorded_by_member_id) && (
                <WriteForm
                  operation={{ kind: "void-payment", id: payment.id }}
                  report={view.report}
                  confirmText="Void this recorded payment?"
                >
                  {(pending) => (
                    <button className="danger" disabled={pending}>
                      {pending ? "Please wait…" : "Void payment"}
                    </button>
                  )}
                </WriteForm>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No payments recorded yet.</p>
      )}
    </section>
  );
}

function SettlementTransferRow({
  transfer,
  names,
  progress,
  paymentView,
}: {
  transfer: Transfer;
  names: Map<string, string>;
  progress?: ReturnType<typeof settlementProgress>["progress"][number];
  paymentView?: PaymentView;
}) {
  const receiver = names.get(transfer.to);
  const hasRemainingBalance = progress !== undefined && progress.remaining > 0n;
  const isPayer = paymentView?.actorId === transfer.from;
  const isRecipient = paymentView?.actorId === transfer.to;
  const canRecordPayment = paymentView && (paymentView.admin || isPayer || isRecipient);
  const canUseUpi = hasRemainingBalance && paymentView && (paymentView.admin || isPayer);
  const upi = canUseUpi && receiver && paymentView.upi;
  const vpa = upi && upi.ids[transfer.to];
  const href =
    upi && vpa && receiver && progress
      ? upiPayLink({ vpa, name: receiver, amountPaise: progress.remaining, trip: upi.trip })
      : undefined;
  const status = progress?.remaining === 0n ? "Paid" : progress?.paid ? "Part paid" : "Pending";

  return (
    <li className={progress ? "payment-row" : undefined}>
      <span>
        {names.get(transfer.from)} <span className="accent">→</span> {receiver}
      </span>
      {progress ? (
        <div className="payment-values">
          <strong
            className={`payment-status ${status === "Paid" ? "positive" : status === "Part paid" ? "accent" : ""}`}
          >
            {status}
          </strong>
          <span className="amount muted">
            {money(progress.paid)} of {money(transfer.amountPaise)} paid
          </span>
        </div>
      ) : (
        <strong className="amount">{money(transfer.amountPaise)}</strong>
      )}
      {href ? (
        <UpiPayment key={href} href={href} />
      ) : (
        upi && <p className="upi-hint muted">Ask {receiver} to add a UPI ID</p>
      )}
      {canRecordPayment && progress && hasRemainingBalance && (
        <RecordPayment transfer={transfer} remaining={progress.remaining} report={paymentView.report} />
      )}
    </li>
  );
}

function SpendChart({ title, entries }: { title: string; entries: [string, number][] }) {
  const maximum = entries.reduce((max, [, amount]) => Math.max(max, amount), 1);
  return (
    <figure className="glass chart" aria-label={title}>
      <figcaption className="eyebrow">{title}</figcaption>
      {entries.length ? (
        entries.map(([label, amount]) => (
          <div className="bar" key={label}>
            <span>{label}</span>
            <span className="track" aria-hidden>
              <span style={{ width: `${(amount / maximum) * 100}%` }} />
            </span>
            <span className="amount">{money(amount)}</span>
          </div>
        ))
      ) : (
        <p className="muted">No spending recorded.</p>
      )}
    </figure>
  );
}

export function TripAnalysis({
  analysis,
  paymentView,
  state,
}: {
  analysis: Analysis;
  paymentView?: PaymentView;
  state: TripState;
}) {
  const names = new Map(
    paymentView?.members.map(({ id, name }) => [id, name]) ??
      analysis.per_person.map(({ member_id, name }) => [member_id, name]),
  );
  const transfers = analysis.settlement.transfers;
  const settlement =
    paymentView &&
    settlementProgress(
      transfers,
      Object.fromEntries(analysis.per_person.map(({ member_id, net_paise }) => [member_id, net_paise])),
      paymentView.payments
        .filter((payment) => !payment.voided_at)
        .map((payment) => ({
          from: payment.from_member_id,
          to: payment.to_member_id,
          amountPaise: payment.amount_minor,
        })),
    );
  const allSettled = settlement && settlement.totalPaid === settlement.totalPlanned;
  return (
    <div className="stack">
      <div className="section-head">
        <h2>Trip analysis</h2>
        <div>
          <span className="eyebrow">Total spent</span> <strong className="amount">{money(analysis.total_paise)}</strong>
        </div>
      </div>
      {state.budget && (
        <section className="glass budget-card budget-analysis" aria-labelledby="budget-analysis-title">
          <h3 id="budget-analysis-title">Budget vs actual</h3>
          <BudgetReadout
            budget={state.budget}
            spend={budgetSpend(state.expenses)}
            currency={state.trip.base_currency}
          />
        </section>
      )}
      <div className="charts">
        <SpendChart title="By category" entries={Object.entries(analysis.by_category).sort((a, b) => b[1] - a[1])} />
        <SpendChart
          title="By day"
          entries={Object.entries(analysis.by_day)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, amount]) => [dayLabel(date), amount])}
        />
      </div>
      <div className="glass ledger-table">
        <table>
          <caption className="eyebrow">Who owes whom</caption>
          <thead>
            <tr>
              <th scope="col">Traveller</th>
              <th scope="col">Paid</th>
              <th scope="col">Consumed</th>
              <th scope="col">Net</th>
            </tr>
          </thead>
          <tbody>
            {analysis.per_person.map((person) => (
              <tr key={person.member_id}>
                <th scope="row">{person.name}</th>
                <td className="amount">{money(person.paid_paise)}</td>
                <td className="amount">{money(person.consumed_paise)}</td>
                <td className={`amount ${person.net_paise < 0 ? "negative" : "positive"}`}>
                  {person.net_paise > 0 ? "+" : ""}
                  {money(person.net_paise)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="glass settlement">
        <h3>Settlement plan</h3>
        {settlement && (
          <div className="payment-summary">
            <div className="payment-totals">
              <span className="eyebrow">Settled so far</span>
              <strong className="amount">
                {money(settlement.totalPaid)} of {money(settlement.totalPlanned)} paid
              </strong>
            </div>
            {allSettled && <strong className="payment-status positive">All settled</strong>}
          </div>
        )}
        {transfers.length ? (
          <ul>
            {transfers.map((transfer, index) => (
              <SettlementTransferRow
                key={index}
                transfer={transfer}
                names={names}
                progress={settlement?.progress[index]}
                paymentView={paymentView}
              />
            ))}
          </ul>
        ) : (
          !settlement && <p className="muted">Everyone is settled.</p>
        )}
      </section>
      {settlement && (
        <div className="glass ledger-table">
          <table>
            <caption className="eyebrow">Remaining balances</caption>
            <thead>
              <tr>
                <th scope="col">Traveller</th>
                <th scope="col">Remaining net</th>
              </tr>
            </thead>
            <tbody>
              {analysis.per_person.map(({ member_id, name }) => {
                const net = settlement.remainingNet.get(member_id)!;
                return (
                  <tr key={member_id}>
                    <th scope="row">{name}</th>
                    <td className={`amount ${net < 0n ? "negative" : net > 0n ? "positive" : ""}`}>
                      {net > 0n ? "+" : ""}
                      {money(net)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {paymentView && <PaymentHistory view={paymentView} names={names} />}
    </div>
  );
}
