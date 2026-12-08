import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function capture(page: Page, name: string, info: TestInfo) {
  const root = process.env.TRIPSPLIT_STAGE7_SCREENSHOTS;
  if (!root) return;
  const folder = path.join(root, info.project.name);
  await mkdir(folder, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: path.join(folder, `${name}.jpg`),
    fullPage: true,
    scale: "css",
    type: "jpeg",
    quality: 90,
    mask: [page.locator(".invite code")],
    maskColor: "#44321c",
    animations: "disabled",
  });
}

test("trip budget tracks expenses and informs admins and members", async ({ page, browser, baseURL }, info) => {
  await page.goto("/");
  const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a trip" }) });
  await create.getByLabel("Trip name").fill("Rajasthan Road Trip");
  await create.getByLabel("Origin").fill("Delhi");
  await create.getByLabel("Destination").fill("Udaipur");
  await create.getByLabel("Start date").fill(day(-1));
  await create.getByLabel("End date").fill(day(3));
  await create.getByLabel("Your name").fill("Aman");
  await create.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trip$/);
  await expect(page.getByRole("heading", { name: "Set a trip budget" })).toBeVisible();
  await capture(page, "01-set-budget", info);

  const invite = await page.getByRole("link", { name: "Invite link" }).getAttribute("href");
  expect(invite).toBeTruthy();
  await page.getByRole("button", { name: "Set budget", exact: true }).click();
  await page.getByLabel("Total budget (₹)").fill("1000");
  await page.getByLabel("food (₹)").fill("600");
  await page.getByRole("button", { name: "Save budget" }).click();

  const card = page.getByRole("region", { name: "Budget", exact: true });
  const tripProgress = card.getByRole("progressbar", { name: "Trip total" });
  const foodProgress = card.getByRole("progressbar", { name: "food" });
  const save = page.getByRole("button", { name: "Save expense" });
  await expect(tripProgress).toHaveAttribute("aria-valuenow", "0");
  async function startExpense(title: string, amount: string, category: string) {
    await page.getByRole("button", { name: "Add expense" }).click();
    await page.getByLabel("Title", { exact: true }).fill(title);
    await page.getByRole("radio", { name: category, exact: true }).check();
    await page.getByLabel("Amount (₹)").fill(amount);
  }

  await startExpense("Lunch in Jaipur", "400", "food");
  await save.click();
  await expect(tripProgress).toHaveAttribute("aria-valuetext", "₹400.00 of ₹1,000.00 spent");
  await expect(foodProgress).toHaveAttribute("aria-valuetext", "₹400.00 of ₹600.00 spent");
  await expect(card.getByText("₹600.00 left", { exact: true })).toBeVisible();
  await expect(card.getByText(/per day left for \d+ remaining days/)).toBeVisible();
  await capture(page, "02-budget-ok", info);

  await startExpense("Jaipur guesthouse", "400", "stay");
  await expect(page.locator(".budget-badge")).toHaveText("Nearing the budget");
  await save.click();
  await expect(tripProgress).toHaveAttribute("aria-valuenow", "80");
  await expect(card.getByText("Nearing the budget")).toBeVisible();
  await expect(card.getByText("₹200.00 left", { exact: true })).toBeVisible();
  await capture(page, "03-budget-near", info);

  await startExpense("Dinner in Udaipur", "50", "food");
  await expect(page.locator(".budget-badge")).toHaveText("Nearing the budget");
  await page.getByLabel("Amount (₹)").fill("250");
  await expect(page.locator(".budget-badge")).toHaveText("This will take you ₹50.00 over budget");
  await expect(save).toBeEnabled();
  await capture(page, "04-add-expense-over", info);
  await save.click();
  await expect(tripProgress).toHaveAttribute("aria-valuetext", "₹1,050.00 of ₹1,000.00 spent");
  await expect(tripProgress).toHaveAttribute("aria-valuenow", "100");
  await expect(foodProgress).toHaveAttribute("aria-valuetext", "₹650.00 of ₹600.00 spent");
  await expect(card.getByText("₹50.00 over budget", { exact: true })).toBeVisible();
  await expect(card.getByText("Over budget by ₹50.00", { exact: true })).toHaveCount(2);
  await capture(page, "05-budget-over", info);

  const context = await browser.newContext({ baseURL, viewport: page.viewportSize() ?? undefined });
  try {
    const member = await context.newPage();
    await member.goto(invite!);
    await member.getByLabel("Your name").fill("Meera");
    await member.getByRole("button", { name: "Join", exact: true }).click();
    await expect(member).toHaveURL(/\/trip$/);
    await expect(member.getByRole("region", { name: "Budget", exact: true })).toBeVisible();
    await expect(member.getByRole("button", { name: /^(Set|Edit|Clear) budget$/ })).toHaveCount(0);
  } finally {
    await context.close();
  }

  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Close trip", exact: true }).click();
  await expect(page.getByRole("region", { name: "Budget vs actual" })).toBeVisible();
  await page.getByRole("navigation", { name: "Trip sections" }).getByRole("button", { name: "Expenses" }).click();
  await expect(card).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit budget" })).toHaveCount(0);

  await page.goto("/demo");
  await page.getByRole("navigation", { name: "Trip sections" }).getByRole("button", { name: "Expenses" }).click();
  await expect(page.getByRole("region", { name: /budget/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^(Set|Edit|Clear) budget$/ })).toHaveCount(0);
});
