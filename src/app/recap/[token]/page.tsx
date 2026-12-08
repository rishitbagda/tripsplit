import { notFound } from "next/navigation";
import { categorySharePercent } from "../../../lib/trip/recap";
import { getRecapByToken } from "../../../lib/server/supabase-admin";
import { RecapPrint } from "../../../components/recap/recap-print";
import { dayLabel, decimal, money } from "../../../lib/trip/trip-types";

export const dynamic = "force-dynamic";

export default async function RecapPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const recap = await getRecapByToken(token).catch(() => null);
  if (!recap) notFound();

  const format = (paise: number) =>
    recap.base_currency === "INR" ? money(paise) : `${recap.base_currency} ${decimal(paise)}`;
  const dates = [recap.start_date, recap.end_date].flatMap((day) => (day ? [dayLabel(day)] : []));
  const { biggest_spender: spender, costliest_day: day, top_category: category } = recap;
  return (
    <>
      <header className="recap-hero">
        <p className="eyebrow">TripSplit · Trip recap</p>
        <h1>{recap.name}</h1>
        <RecapPrint name={recap.name} />
        {!!recap.route.length && <p className="recap-route">{recap.route.join(" → ")}</p>}
        <p className="muted">
          {dates.length ? `${dates.join(" – ")} · ` : ""}
          {recap.base_currency}
        </p>
        <dl className="recap-stats">
          <div>
            <dt>Trip total</dt>
            <dd>{format(recap.total_paise)}</dd>
          </div>
          <div>
            <dt>Expenses</dt>
            <dd>{recap.expense_count}</dd>
          </div>
          <div>
            <dt>Travellers</dt>
            <dd>{recap.travellers.length}</dd>
          </div>
        </dl>
      </header>
      <section className="recap-section">
        <h2>Highlights</h2>
        <dl className="recap-highlights">
          <div>
            <dt>Biggest spender</dt>
            <dd>
              {spender ? (
                <>
                  {spender.name}
                  <small>{format(spender.paise)} paid</small>
                </>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt>Costliest day</dt>
            <dd>
              {day ? (
                <>
                  {dayLabel(day.name)}
                  <small>{format(day.paise)}</small>
                </>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt>Top category</dt>
            <dd>
              {category ? (
                <>
                  <span className="recap-category">{category.name}</span>
                  <small>
                    {format(category.paise)} · {String(categorySharePercent(category.paise, recap.total_paise))}% of
                    total
                  </small>
                </>
              ) : (
                "—"
              )}
            </dd>
          </div>
        </dl>
      </section>
      <section className="recap-section">
        <h2>Travellers</h2>
        <ul className="recap-travellers">
          {recap.travellers.map((name, index) => (
            <li key={index}>{name}</li>
          ))}
        </ul>
      </section>
      <section className="recap-section">
        <h2>Settlement plan</h2>
        {recap.settlement_plan.length ? (
          <ul className="recap-transfers">
            {recap.settlement_plan.map(({ from, to, paise }, index) => (
              <li key={index}>
                <span>
                  {from} → {to}
                </span>
                <strong>{format(paise)}</strong>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No transfers needed.</p>
        )}
      </section>
      {!!recap.expenses?.length && (
        <section className="recap-section recap-history">
          <h2>Spend history</h2>
          <p className="muted">Every expense in date order, with how it was split.</p>
          <ol className="recap-expenses">
            {recap.expenses.map((expense, index) => (
              <li key={index}>
                <div className="recap-expense-main">
                  <span className="recap-expense-date">{dayLabel(expense.date)}</span>
                  <strong>{expense.title}</strong>
                  <span className="recap-category">{expense.category}</span>
                  <strong className="recap-expense-amount">{format(expense.amount_paise)}</strong>
                </div>
                <p className="muted">
                  {expense.paid_by} paid · {expense.split_mode === "exact" ? "Exact split" : "Equal split"}:{" "}
                  {expense.split.map(({ name, paise }) => `${name} ${format(paise)}`).join(", ")}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
