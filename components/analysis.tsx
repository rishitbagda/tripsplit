import { dayLabel, money, type Analysis } from "../lib/trip-types";

function SpendChart({ title, entries }: { title: string; entries: [string, number][] }) {
  const maximum = entries.reduce((max, [, amount]) => Math.max(max, amount), 1);
  return <figure className="glass chart" aria-label={title}>
    <figcaption className="eyebrow">{title}</figcaption>
    {entries.length ? entries.map(([label, amount]) => <div className="bar" key={label}>
      <span>{label}</span>
      <span className="track" aria-hidden><span style={{ width: `${amount / maximum * 100}%` }} /></span>
      <span className="amount">{money(amount)}</span>
    </div>) : <p className="muted">No spending recorded.</p>}
  </figure>;
}

export function TripAnalysis({ analysis }: { analysis: Analysis }) {
  const names = new Map(analysis.per_person.map((person) => [person.member_id, person.name]));
  return <div className="stack">
    <div className="section-head">
      <h2>Trip analysis</h2>
      <div><span className="eyebrow">Total spent</span> <strong className="amount">{money(analysis.total_paise)}</strong></div>
    </div>
    <div className="charts">
      <SpendChart title="By category" entries={Object.entries(analysis.by_category).sort((a, b) => b[1] - a[1])} />
      <SpendChart title="By day" entries={Object.entries(analysis.by_day).sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => [dayLabel(date), amount])} />
    </div>
    <div className="glass ledger-table">
      <table>
        <caption className="eyebrow">Per-person ledger</caption>
        <thead><tr><th scope="col">Traveller</th><th scope="col">Paid</th><th scope="col">Consumed</th><th scope="col">Net</th></tr></thead>
        <tbody>{analysis.per_person.map((person) => <tr key={person.member_id}>
          <th scope="row">{person.name}</th>
          <td className="amount">{money(person.paid_paise)}</td>
          <td className="amount">{money(person.consumed_paise)}</td>
          <td className={`amount ${person.net_paise < 0 ? "negative" : "positive"}`}>{money(person.net_paise)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <section className="glass settlement">
      <h3>{analysis.settlement.simplified ? "Simplified settlement suggestion" : "Exact settlement — fewest transfers"}</h3>
      {analysis.settlement.transfers.length ? <ul>
        {analysis.settlement.transfers.map((transfer, index) => <li key={index}>
          <span>{names.get(transfer.from)} <span className="accent">→</span> {names.get(transfer.to)}</span>
          <strong className="amount">{money(transfer.amountPaise)}</strong>
        </li>)}
      </ul> : <p className="muted">Everyone is settled.</p>}
    </section>
  </div>;
}
