/**
 * UPI payment links (upi://pay?...) for settling transfers in one tap, plus
 * VPA (virtual payment address) validation. Links carry amount, payee name
 * and a trip reference note; malformed VPAs are rejected before a link is
 * ever rendered.
 */

/** Validate a UPI virtual payment address (name@bank) before it is stored or linked. */
export function isValidVpa(vpa: string): boolean {
  const trimmed = vpa.trim();
  return trimmed.length <= 320 && /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(trimmed);
}

/**
 * Build a upi://pay deep link for one settlement transfer: exact amount in
 * paise, payee name, and a note that ties the payment back to the trip.
 */
export function upiPayLink({
  vpa,
  name,
  amountPaise,
  trip,
}: {
  vpa: string;
  name: string;
  amountPaise: number | bigint;
  trip: string;
}): string {
  const paise = BigInt(amountPaise);
  const rupees = `${paise / 100n}.${(paise % 100n).toString().padStart(2, "0")}`;
  const fields = { pa: vpa.trim(), pn: name, am: rupees, cu: "INR", tn: `${trip} settlement` };
  return (
    "upi://pay?" +
    Object.entries(fields)
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join("&")
  );
}

export function parseUpiQr(payload: string): { vpa: string; name: string } | null {
  const match = /^upi:\/\/pay\?([^#]*)$/i.exec(payload.trim());
  if (!match) return null;
  const params = new URLSearchParams(match[1]);
  const vpa = params.get("pa")?.trim();
  if (!vpa || params.getAll("pa").length !== 1 || !isValidVpa(vpa)) return null;
  return { vpa, name: params.get("pn")?.trim() ?? "" };
}
