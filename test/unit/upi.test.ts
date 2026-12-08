import assert from "node:assert/strict";
import { test } from "node:test";
import { parseUpiQr } from "../../src/lib/money/upi";

test("extracts a valid UPI ID and optional display name", () => {
  assert.deepEqual(parseUpiQr("upi://pay?pa=riya@demobank&pn=Riya"), { vpa: "riya@demobank", name: "Riya" });
  assert.deepEqual(parseUpiQr("upi://pay?pa=riya@demobank"), { vpa: "riya@demobank", name: "" });
});

test("rejects a missing, invalid, or ambiguous UPI ID", () => {
  assert.equal(parseUpiQr("upi://pay?pn=Riya"), null);
  assert.equal(parseUpiQr("upi://pay?pa=riya@1bank"), null);
  assert.equal(parseUpiQr("upi://pay?pa=&pn=Riya"), null);
  assert.equal(parseUpiQr("upi://pay?pa=riya@demobank&pa=other@demobank"), null);
});

test("ignores payment and merchant fields", () => {
  assert.deepEqual(parseUpiQr("upi://pay?pa=riya@demobank&am=0.01&tn=note&mc=1234&cu=USD"), {
    vpa: "riya@demobank",
    name: "",
  });
});

test("rejects non-UPI schemes and other UPI operations", () => {
  assert.equal(parseUpiQr("https://pay?pa=riya@demobank"), null);
  assert.equal(parseUpiQr("upi://collect?pa=riya@demobank"), null);
  assert.equal(parseUpiQr("upi://pay.example?pa=riya@demobank"), null);
});

test("decodes URL-encoded addresses and display names", () => {
  assert.deepEqual(parseUpiQr("upi://pay?pa=riya%2Dtest%40demobank&pn=Riya+%26+Caf%C3%A9"), {
    vpa: "riya-test@demobank",
    name: "Riya & Café",
  });
});
