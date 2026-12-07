export function isValidVpa(vpa: string): boolean {
  const trimmed = vpa.trim();
  return trimmed.length <= 320 && /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(trimmed);
}

export function upiPayLink({ vpa, name, amountPaise, trip }: {
  vpa: string;
  name: string;
  amountPaise: number | bigint;
  trip: string;
}): string {
  const paise = BigInt(amountPaise);
  const rupees = `${paise / 100n}.${(paise % 100n).toString().padStart(2, "0")}`;
  const fields = { pa: vpa.trim(), pn: name, am: rupees, cu: "INR", tn: `${trip} settlement` };
  return "upi://pay?" + Object.entries(fields)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&");
}
