import { expect, test, type BrowserContext, type Page } from "@playwright/test";
const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);

test("simultaneous writers: no lost expenses, safe same-expense edits, add racing close", async ({ page, browser, baseURL }) => {
  test.setTimeout(240_000);
  const contexts: BrowserContext[] = [];
  const tab = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
  const hydrated = async (p: Page, name: string) => {
    await expect(async () => {
      await tab(p, name).click();
      await expect(p.getByRole("heading", { name: name === "Expenses" ? "Expense ledger" : name })).toBeVisible({ timeout: 2500 });
    }).toPass({ timeout: 30_000 });
  };
  async function join(code: string, name: string) {
    const ctx = await browser.newContext({ baseURL, viewport: page.viewportSize() ?? undefined });
    contexts.push(ctx);
    const p = await ctx.newPage();
    await p.goto("/");
    const f = p.locator("form").filter({ has: p.getByRole("heading", { name: "Join a trip" }) });
    await f.getByLabel("Trip code").fill(code.toLowerCase());
    await f.getByLabel("Your name").fill(name);
    await f.getByRole("button", { name: "Join", exact: true }).click();
    await expect(p).toHaveURL(/\/trip$/);
    return p;
  }
  async function openForm(p: Page, title: string, amount: string) {
    await expect(async () => {
      await p.getByRole("button", { name: "Add expense", exact: true }).click();
      await expect(p.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 2500 });
    }).toPass({ timeout: 30_000 });
    await p.getByLabel("Title", { exact: true }).fill(title);
    await p.getByLabel("Amount (₹)", { exact: true }).fill(amount);
  }

  try {
    await page.goto("/");
    const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a trip" }) });
    await create.getByLabel("Trip name").fill("Race Check");
    await create.getByLabel("Origin").fill("Delhi");
    await create.getByLabel("Destination").fill("Goa");
    await create.getByLabel("Start date").fill(day(-1));
    await create.getByLabel("End date").fill(day(3));
    await create.getByLabel("Your name").fill("Aman");
    await create.getByRole("button", { name: "Create trip" }).click();
    await expect(page).toHaveURL(/\/trip$/);
    const code = (await page.locator("code").innerText()).trim();
    const riya = await join(code, "Riya");
    const karan = await join(code, "Karan");
    for (const p of [page, riya, karan]) await p.reload();

    // A) Three people add different expenses at the same moment.
    const entries: [Page, string, string, number][] = [[page, "Aman lunch", "100.00", 10000], [riya, "Riya cab", "250.50", 25050], [karan, "Karan snacks", "75.25", 7525]];
    for (const [p, t, a] of entries) await openForm(p, t, a);
    await Promise.all(entries.map(([p]) => p.getByRole("button", { name: "Save expense" }).click()));
    for (const [p] of entries) {
      await expect(p.getByRole("button", { name: "Saving…" })).toHaveCount(0, { timeout: 60_000 });
      await expect(p.getByRole("button", { name: "Save expense" })).toHaveCount(0, { timeout: 60_000 });
    }
    await Promise.all([page, riya, karan].map((p) => p.reload()));
    for (const p of [page, riya, karan]) {
      await expect(p.getByRole("button", { name: /Aman lunch/ })).toBeVisible();
      await expect(p.getByRole("button", { name: /Riya cab/ })).toBeVisible();
      await expect(p.getByRole("button", { name: /Karan snacks/ })).toBeVisible();
      await expect(p.locator(".ledger-summary")).toContainText("3 entries, ₹425.75");
    }
    // Everyone is in all three equal splits, so each person's net is paid minus a third of the total.
    const balances = page.locator(".balance-summary");
    const rows = await balances.locator("li").allInnerTexts();
    const parse = (name: string) => rows.find((r) => r.includes(name))!.replace(/\s+/g, " ");
    // Totals: paid 100.00 / 250.50 / 75.25; each consumed 141.9166...; nets must sum to zero.
    expect(parse("Riya")).toMatch(/is owed/);
    expect(parse("Aman")).toMatch(/owes/);
    expect(parse("Karan")).toMatch(/owes/);
    const cents = (s: string) => { const n = Math.round(parseFloat(s.match(/₹([\d,]+\.\d{2})/)![1].replace(/,/g, "")) * 100); return /is owed/.test(s) ? n : /owes/.test(s) ? -n : 0; };
    expect(["Aman", "Riya", "Karan"].reduce((sum, n) => sum + cents(parse(n)), 0)).toBe(0);
    // Riya paid 250.50 and consumes a third of 425.75 (141.91 or 141.92 after paisa rounding).
    expect(Math.abs(cents(parse("Riya")) - (25050 - 14192))).toBeLessThanOrEqual(1);

    // B) Two people edit the same expense from the same version.
    for (const p of [page, riya]) await p.getByRole("button", { name: /Aman lunch/ }).click();
    for (const p of [page, riya]) await p.getByRole("button", { name: "Edit expense" }).click();
    await page.getByLabel("Title", { exact: true }).fill("Lunch edited by Aman");
    await riya.getByLabel("Title", { exact: true }).fill("Lunch edited by Riya");
    await page.getByRole("button", { name: "Save expense" }).click();
    await expect(page.getByRole("button", { name: /Lunch edited by Aman/ })).toBeVisible({ timeout: 30_000 });
    await riya.getByRole("button", { name: "Save expense" }).click();
    await expect(riya.getByText(/Updated by someone else/)).toBeVisible({ timeout: 30_000 });
    await riya.reload();
    await expect(riya.getByRole("button", { name: /Lunch edited by Aman/ })).toBeVisible();
    await expect(riya.getByRole("button", { name: /Lunch edited by Riya/ })).toHaveCount(0);
    await expect(riya.locator(".ledger-summary")).toContainText("3 entries, ₹425.75");

    // C) A member adds an expense at the same moment the admin closes the trip.
    await openForm(karan, "Last minute", "60.00");
    await tab(page, "Close").click();
    page.once("dialog", (dialog) => dialog.accept());
    await Promise.all([
      karan.getByRole("button", { name: "Save expense" }).click(),
      page.getByRole("button", { name: "Close trip", exact: true }).click(),
    ]);
    await expect(karan.getByRole("button", { name: "Saving…" })).toHaveCount(0, { timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "Trip analysis" })).toBeVisible({ timeout: 30_000 });
    await page.reload();
    const total = (await page.locator(".trip-hero, body").first().innerText()).match(/TRIP TOTAL\s*₹([\d,]+\.\d{2})/i)?.[1];
    expect(["485.75", "425.75"]).toContain(total);
    await karan.reload();
    await expect(karan.getByText("Trip closed").first()).toBeVisible();
    await tab(karan, "Expenses").click();
    const included = await karan.getByRole("button", { name: /Last minute/ }).count();
    expect(total).toBe(included ? "485.75" : "425.75");
    await tab(karan, "Analysis").click();
    await expect(karan.getByText(`₹${total}`).first()).toBeVisible();
    console.log("RACE-CLOSE", included ? "expense landed before close and is in the analysis" : "expense rejected after close, analysis excludes it", "total", total);
  } finally {
    for (const c of contexts) await c.close();
  }
});
