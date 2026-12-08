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

test("route map locates stops and draws the itinerary", async ({ page }, info) => {
  await page.goto("/");
  const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a trip" }) });
  await create.getByLabel("Trip name").fill("Map Check Trip");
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
  const card = page.getByRole("region", { name: "Route map" });
  await expect(card).toBeVisible();
  // Geocoding runs at one lookup per second; give it room before judging.
  await expect(card.locator(".map-canvas")).toBeVisible({ timeout: 30_000 });
  await expect(card.locator(".leaflet-tooltip", { hasText: "Delhi" })).toBeVisible({ timeout: 10_000 });
  await expect(card.locator(".leaflet-tooltip", { hasText: "Udaipur" })).toBeVisible();
  await capture(page, "12-route-map", info);
});
