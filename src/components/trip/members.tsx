/** Member roster: roles, join/leave dates, UPI handles, and admin controls for marking members left. */

import { useRef } from "react";
import { UpiQrUpload } from "../settlement/upi-qr-upload";
import { dayLabel, money, type TripState } from "../../lib/trip/trip-types";
import { WriteForm, type Report } from "./trip-write";

export function Members({
  state,
  memberId,
  admin,
  editable,
  mayLeave,
  report,
  memberUpi,
}: {
  state: TripState;
  memberId?: string;
  admin: boolean;
  editable: boolean;
  mayLeave: boolean;
  report: Report;
  memberUpi?: Record<string, string>;
}) {
  return (
    <div className="stack">
      <div className="section-head">
        <h2>Members</h2>
        {mayLeave && (
          <WriteForm
            operation={{ kind: "leave" }}
            report={report}
            confirmText="Leave this trip? Your past expenses and shares will stay in the ledger."
          >
            {(pending) => (
              <button className="danger" disabled={pending}>
                Leave trip
              </button>
            )}
          </WriteForm>
        )}
      </div>
      {state.members.map((member) => {
        const net = state.net_balances[member.id] ?? 0;
        return (
          <article className="glass member-card" key={member.id}>
            <div className="section-head">
              <h3>
                {member.name}
                {member.id === memberId && <small className="muted"> · You</small>}
              </h3>
              <span className={`amount ${net < 0 ? "negative" : "positive"}`}>{money(net)}</span>
            </div>
            <p className="muted">
              <span className="badge">{member.role}</span> Joined {dayLabel(member.joined_date)}
              {member.left_date && <> · Left {dayLabel(member.left_date)}</>}
            </p>
            {memberUpi && member.id === memberId && (
              <UpiSettings key={memberUpi[member.id] ?? ""} value={memberUpi[member.id]} report={report} />
            )}
            {admin && editable && !member.left_at && (
              <div className="actions">
                <WriteForm
                  key={member.role}
                  className="inline"
                  operation={{ kind: "role", id: member.id }}
                  report={report}
                >
                  {(pending) => (
                    <>
                      <select name="role" aria-label={`Role for ${member.name}`} defaultValue={member.role}>
                        <option value="admin">Admin</option>
                        <option value="member">Member</option>
                      </select>
                      <button disabled={pending}>Save role</button>
                    </>
                  )}
                </WriteForm>
                {member.id !== memberId && (
                  <WriteForm
                    operation={{ kind: "mark-left", id: member.id }}
                    report={report}
                    confirmText={`Mark ${member.name} as left?`}
                  >
                    {(pending) => (
                      <button className="danger" disabled={pending}>
                        Mark left
                      </button>
                    )}
                  </WriteForm>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

function UpiSettings({ value, report }: { value?: string; report: Report }) {
  const typedInput = useRef<HTMLInputElement>(null);
  return (
    <div className="upi-settings">
      <WriteForm operation={{ kind: "set-upi" }} report={report} onDone={() => report("UPI ID updated.")}>
        {(pending) => (
          <>
            <div className="upi-field">
              <label>
                UPI ID (optional)
                <input
                  ref={typedInput}
                  name="upi_id"
                  defaultValue={value}
                  placeholder="name@bank"
                  aria-describedby="upi-id-help"
                  maxLength={340}
                  autoCapitalize="none"
                  spellCheck={false}
                  disabled={pending}
                />
              </label>
              <button disabled={pending}>{pending ? "Saving…" : "Save UPI ID"}</button>
            </div>
            <p className="muted" id="upi-id-help">
              Visible only to trip members. Save an empty field to clear your UPI ID.
            </p>
          </>
        )}
      </WriteForm>
      <UpiQrUpload report={report} typedInput={typedInput} />
    </div>
  );
}
