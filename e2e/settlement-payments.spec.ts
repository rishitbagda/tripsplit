import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

test("travellers record and void installments on a closed trip", async ({ page, browser, baseURL }, info) => {
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const contexts: BrowserContext[] = [];
  async function join(invite: string, name: string) {
    const context = await browser.newContext({ baseURL, viewport: page.viewportSize() ?? undefined });
    contexts.push(context);
    const member = await context.newPage();
    await member.goto(invite);
    await member.getByLabel("Your name").fill(name);
    await member.getByRole("button", { name: "Join", exact: true }).click();
    await expect(member).toHaveURL(/\/trip$/);
    return member;
  }
  const transfers = (owner: Page) =>
    owner
      .locator("section")
      .filter({
        has: owner.getByRole("heading", { name: "Settlement plan", exact: true }),
      })
      .getByRole("listitem");
  const transfer = (owner: Page, name: string) => transfers(owner).filter({ hasText: `${name} → Aman` });

  async function record(owner: Page, name: string, prefilled: string, amount = prefilled) {
    const row = transfer(owner, name);
    await row.getByRole("button", { name: "Mark paid" }).click();
    const input = row.getByLabel("Payment amount (₹)");
    await expect(input).toHaveValue(prefilled);
    await input.fill(amount);
    await row.getByRole("button", { name: "Record payment" }).click();
  }

  async function capture(name: string) {
    const root = process.env.TRIPSPLIT_STAGE5_SCREENSHOTS;
    if (!root) return;
    await mkdir(root, { recursive: true });
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.scrollTo(0, 0);
    });
    const viewport = page.viewportSize();
    if (viewport && info.project.name === "desktop") {
      // Keep the sticky trip hero visible alongside the full analysis in the capture.
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.setViewportSize({ width: viewport.width, height });
    }
    try {
      await page.screenshot({
        path: path.join(root, `${info.project.name}-${name}.jpg`),
        fullPage: true,
        mask: [page.locator(".invite code")],
        maskColor: "#44321c",
        scale: "css",
        type: "jpeg",
        quality: 90,
        animations: "disabled",
      });
    } finally {
      if (viewport && info.project.name === "desktop") await page.setViewportSize(viewport);
    }
  }

  try {
    await page.goto("/");
    const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a trip" }) });
    await create.getByLabel("Trip name").fill("Rajasthan Road Trip");
    await create.getByLabel("Origin").fill("Delhi");
    await create.getByLabel("Destination").fill("Udaipur");
    await create.getByLabel("Start date").fill(today);
    await create.getByLabel("End date").fill(tomorrow);
    await create.getByLabel("Your name").fill("Aman");
    await create.getByRole("button", { name: "Create trip" }).click();
    await expect(page).toHaveURL(/\/trip$/);
    const invite = (await page.getByRole("link", { name: "Invite link" }).getAttribute("href"))!;

    await join(invite, "Riya");
    await join(invite, "Karan");
    const payer = await join(invite, "Neha");

    await page.reload();
    for (const [title, cost, category] of [
      ["Jaipur courtyard stay", "1600.00", "stay"],
      ["Train to Udaipur", "800.00", "transport"],
    ]) {
      await page.getByRole("button", { name: "Add expense", exact: true }).click();
      await page.getByLabel("Title", { exact: true }).fill(title);
      await page.getByLabel("Amount (₹)", { exact: true }).fill(cost);
      await page.getByText(category, { exact: true }).click();
      await expect(page.getByRole("checkbox", { name: "Neha", exact: true })).toBeChecked();
      await page.getByRole("button", { name: "Save expense" }).click();
      await expect(page.getByRole("button", { name: new RegExp(title) })).toBeVisible();
    }
    await page.getByRole("button", { name: "Close", exact: true }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Close trip", exact: true }).click();
    await expect(transfers(page)).toHaveCount(3);

    await payer.reload();
    await expect(transfer(payer, "Riya")).toBeVisible();
    await expect(transfer(payer, "Riya").getByRole("button", { name: "Mark paid" })).toHaveCount(0);
    await expect(transfer(payer, "Neha")).toContainText("Pending");
    await record(payer, "Neha", "600.00", "601.00");
    await expect(transfer(payer, "Neha").getByRole("alert")).toHaveText("That is more than is still owed.");
    await transfer(payer, "Neha").getByLabel("Payment amount (₹)").fill("250.00");
    await transfer(payer, "Neha").getByRole("button", { name: "Record payment" }).click();
    await expect(transfer(payer, "Neha")).toContainText("Part paid");
    await expect(transfer(payer, "Neha")).toContainText("₹250.00 of ₹600.00 paid");
    await expect(
      payer.getByRole("table", { name: "Remaining balances" }).getByRole("row", { name: "Neha" }),
    ).toContainText("−₹350.00");

    await page.reload();
    await record(page, "Riya", "600.00");
    await expect(transfer(page, "Riya").getByText("Paid", { exact: true })).toBeVisible();
    await expect(transfer(page, "Karan")).toContainText("Pending");
    await expect(transfer(page, "Neha")).toContainText("Part paid");
    await capture("mixed-payments");

    await payer.reload();
    await record(payer, "Neha", "350.00");
    await expect(transfer(payer, "Neha").getByText("Paid", { exact: true })).toBeVisible();
    await expect(payer.getByText("Recorded by Neha", { exact: false })).toHaveCount(2);

    await page.reload();
    await record(page, "Karan", "600.00");
    await expect(page.getByText("All settled", { exact: true })).toBeVisible();
    await expect(page.getByText("₹1,800.00 of ₹1,800.00 paid")).toBeVisible();
    await capture("all-settled");

    await payer.reload();
    const history = payer.getByRole("region", { name: "Payment history" });
    const installment = history.getByRole("listitem").filter({ hasText: "₹350.00" });
    payer.once("dialog", (dialog) => dialog.accept());
    await installment.getByRole("button", { name: "Void payment" }).click();
    await expect(installment.getByText("Voided", { exact: true })).toBeVisible();
    await expect(transfer(payer, "Neha")).toContainText("Part paid");
    await expect(payer.getByText("All settled", { exact: true })).toHaveCount(0);

    await payer.goto("/demo");
    await expect(payer.getByRole("heading", { name: "Settlement plan" })).toBeVisible();
    await expect(payer.getByRole("button", { name: /Mark paid|Void payment/ })).toHaveCount(0);
    await expect(payer.getByRole("heading", { name: "Payment history" })).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
