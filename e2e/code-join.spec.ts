import { expect, test } from "@playwright/test";
import path from "node:path";
const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);
test("typed-code join: invalid codes rejected, mid-trip code join works", async ({ page, browser, baseURL }, info) => {
  const folder = process.env.TRIPSPLIT_SCREENSHOTS ?? "/tmp/codeshots";
  const join = (p: import("@playwright/test").Page) =>
    p.locator("form").filter({ has: p.getByRole("heading", { name: "Join a trip" }) });
  await page.goto("/");
  const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a trip" }) });
  await create.getByLabel("Trip name").fill("Code Join Check");
  await create.getByLabel("Origin").fill("Delhi");
  await create.getByLabel("Destination").fill("Goa");
  await create.getByLabel("Start date").fill(day(-1));
  await create.getByLabel("End date").fill(day(3));
  await create.getByLabel("Your name").fill("Owner");
  await create.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trip$/);
  const code = (await page.locator("code").innerText()).trim();
  await expect(async () => {
    await page.getByRole("button", { name: "Add expense", exact: true }).click();
    await expect(page.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 30000 }); // the first click can land before hydration on a cold page
  await page.getByLabel("Title", { exact: true }).fill("Early dinner");
  await page.getByLabel("Amount (₹)", { exact: true }).fill("90.00");
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page.getByRole("button", { name: /Early dinner/ })).toBeVisible();

  const ctx = await browser.newContext({ baseURL, viewport: page.viewportSize() ?? undefined });
  const g = await ctx.newPage();
  await g.goto("/");
  const f = join(g);
  const results: string[] = [];
  for (const bad of ["ZZZZZZZZZZZZ", "123", "000000000000"]) {
    await f.getByLabel("Trip code").fill(bad);
    await f.getByLabel("Your name").fill("Mallory");
    await f.getByRole("button", { name: "Join", exact: true }).click();
    await g.waitForTimeout(1500);
    const stayed = !/\/trip$/.test(g.url());
    const alert = (await f.getByRole("alert").allInnerTexts()).join("|");
    results.push(`${bad}: stayed=${stayed} alert="${alert}"`);
    expect(stayed).toBe(true);
    expect(alert.length).toBeGreaterThan(0);
  }
  console.log("INVALID", results.join(" ;; "));
  await g.screenshot({
    path: path.join(folder, `code-invalid-${info.project.name}.jpg`),
    type: "jpeg",
    quality: 85,
    fullPage: true,
  });
  await f.getByLabel("Trip code").fill(code.toLowerCase());
  await f.getByLabel("Your name").fill("Latecomer");
  await f.getByRole("button", { name: "Join", exact: true }).click();
  await expect(g).toHaveURL(/\/trip$/);
  await expect(g.getByRole("heading", { name: "Code Join Check" })).toBeVisible();
  await expect(g.getByRole("button", { name: /Early dinner/ })).toBeVisible();
  await expect(g.locator(".travellers")).toContainText("Latecomer");
  await g.screenshot({
    path: path.join(folder, `code-joined-${info.project.name}.jpg`),
    type: "jpeg",
    quality: 85,
    fullPage: true,
  });
  await ctx.close();
});
