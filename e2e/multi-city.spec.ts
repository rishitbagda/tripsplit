import { expect, test } from "@playwright/test";
import path from "node:path";
const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);
test("multi-city route: cities on the way become ordered stops and show in the header", async ({ page }, info) => {
  const folder = process.env.TRIPSPLIT_MULTICITY_SCREENSHOTS;
  await page.goto("/");
  const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a trip" }) });
  await create.getByLabel("Trip name").fill("Rajasthan Loop");
  await create.getByLabel("Origin").fill("Delhi");
  await create.getByLabel("Destination").fill("Udaipur");
  await expect(async () => {
    await create.getByRole("button", { name: "+ Add a city on the way" }).click();
    await expect(create.getByLabel("Stop 1")).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 30000 });
  await create.getByLabel("Stop 1").fill("Jaipur");
  await create.getByRole("button", { name: "+ Add a city on the way" }).click();
  await create.getByLabel("Stop 2").fill("Pushkar");
  await create.getByRole("button", { name: "+ Add a city on the way" }).click();
  await create.getByLabel("Stop 3").fill("Ajmer");
  await create.getByRole("button", { name: "Remove city 3" }).click();
  await create.getByLabel("Start date").fill(day(-1));
  await create.getByLabel("End date").fill(day(3));
  await create.getByLabel("Your name").fill("Owner");
  if (folder) await page.screenshot({ path: path.join(folder, `${info.project.name}-form.jpg`), type: "jpeg" });
  await create.getByRole("button", { name: "Create trip" }).click();
  await expect(page).toHaveURL(/\/trip$/);
  await expect(page.locator(".trip-subtitle")).toContainText("Delhi → Jaipur → Pushkar → Udaipur");
  await page.getByRole("button", { name: "Route", exact: true }).click();
  for (const name of ["Delhi", "Jaipur", "Pushkar", "Udaipur"]) {
    await expect(page.getByRole("article", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("article", { name: "Ajmer", exact: true })).toHaveCount(0);
  if (folder) await page.screenshot({ path: path.join(folder, `${info.project.name}-route.jpg`), type: "jpeg" });
});
