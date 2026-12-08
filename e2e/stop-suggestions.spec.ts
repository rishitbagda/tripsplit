import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function capture(page: Page, name: string, info: TestInfo) {
  const root = process.env.TRIPSPLIT_SCREENSHOTS;
  if (!root) return;
  const folder = path.join(root, info.project.name);
  await mkdir(folder, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: path.join(folder, `${name}.jpg`),
    fullPage: false,
    type: "jpeg",
    quality: 90,
    animations: "disabled",
    mask: [page.locator(".invite code")],
    maskColor: "#44321c",
  });
}

// Uses only demo stops, whose cards are pre-generated: this spec never spends
// a live API call.
test("per-stop suggestions open from the route tab", async ({ page }, info) => {
  await page.goto("/");
  const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a trip" }) });
  await create.getByLabel("Trip name").fill("Suggestions Check Trip");
  await create.getByLabel("Origin").fill("Delhi");
  await create.getByLabel("Destination").fill("Udaipur");
  await create.getByRole("button", { name: "+ Add a city on the way" }).click();
  await create.getByLabel("Stop 1").fill("Jaipur");
  await create.getByLabel("Start date").fill(day(-1));
  await create.getByLabel("End date").fill(day(3));
  await create.getByLabel("Your name").fill("Aman");
  await create.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trip$/);

  await page
    .getByRole("navigation", { name: "Trip sections" })
    .getByRole("button", { name: "Route", exact: true })
    .click();
  const jaipur = page.getByRole("article", { name: "Jaipur", exact: true });
  await jaipur.getByRole("button", { name: "Around Jaipur" }).click();
  await expect(jaipur.locator(".suggestion-card")).toBeVisible({ timeout: 15_000 });
  await expect(jaipur.locator(".suggestion-card")).toContainText("See");
  await expect(jaipur.locator(".suggestion-card")).toContainText("Eat");
  await expect(jaipur.locator(".suggestion-card")).toContainText("Tip");
  await capture(page, "13-stop-suggestions", info);
});
