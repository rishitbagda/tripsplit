import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

test("closed trip recap works without a session and can be revoked", async ({ page, browser, baseURL }, info) => {
  const memberContext = await browser.newContext({ ...info.project.use, baseURL });
  const publicContext = await browser.newContext({ ...info.project.use, baseURL });
  const member = await memberContext.newPage();
  const publicPage = await publicContext.newPage();
  const card = page.getByRole("region", { name: "Share recap" });
  const recapLink = card.getByRole("link");
  const upi = "aman.recap@demobank";
  const screenshotRoot = process.env.TRIPSPLIT_STAGE8_SCREENSHOTS;

  async function capture(owner: Page, name: string, isAdminPage = false) {
    if (!screenshotRoot) return;
    await mkdir(screenshotRoot, { recursive: true });
    await owner.evaluate(() => document.fonts.ready.then(() => undefined));
    const options = {
      path: path.join(screenshotRoot, `${info.project.name}-${name}.png`),
      scale: "css" as const,
      animations: "disabled" as const,
    };
    if (isAdminPage) {
      await owner.evaluate(() => {
        document.querySelector(".recap-share")?.scrollIntoView({ block: "center" });
      });
      await owner.screenshot({
        ...options,
        mask: [recapLink, owner.locator(".invite code"), owner.getByRole("img", { name: "UPI payment QR code" })],
        maskColor: "#44321c",
      });
    } else {
      await owner.screenshot({ ...options, fullPage: true });
    }
  }

  try {
    await page.goto("/");
    const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a trip" }) });
    const today = new Date().toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await create.getByLabel("Trip name").fill("Rajasthan Road Trip");
    await create.getByLabel("Origin").fill("Delhi");
    await create.getByLabel("Destination").fill("Udaipur");
    await create.getByLabel("Start date").fill(today);
    await create.getByLabel("End date").fill(tomorrow);
    await create.getByLabel("Your name").fill("Aman");
    await create.getByRole("button", { name: "Create trip" }).click();
    await expect(page).toHaveURL(/\/trip$/);
    const invite = (await page.getByRole("link", { name: "Invite link" }).getAttribute("href"))!;
    const sessionCookie = (await page.context().cookies()).find(({ name }) => name === "tripsplit_session");
    expect(sessionCookie).toBeDefined();
    const sessionToken = JSON.parse(decodeURIComponent(sessionCookie!.value)).session_token as string;

    await member.goto(invite);
    await member.getByLabel("Your name").fill("Riya");
    await member.getByRole("button", { name: "Join", exact: true }).click();
    await expect(member).toHaveURL(/\/trip$/);
    await page.reload();
    await page.getByRole("button", { name: "Members", exact: true }).click();
    await page.getByLabel("UPI ID (optional)").fill(upi);
    await page.getByRole("button", { name: "Save UPI ID" }).click();
    await expect(page.getByText("UPI ID updated.")).toBeVisible();
    await page.getByRole("button", { name: "Expenses", exact: true }).click();
    await page.getByRole("button", { name: "Add expense", exact: true }).click();
    await page.getByLabel("Title", { exact: true }).fill("Courtyard stay");
    await page.getByLabel("Amount (₹)").fill("1600.00");
    await page.getByText("stay", { exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "Riya", exact: true })).toBeChecked();
    await page.getByRole("button", { name: "Save expense" }).click();
    await expect(page.getByRole("button", { name: /Courtyard stay/ })).toBeVisible();

    await expect(card).toHaveCount(0);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Close trip", exact: true }).click();
    await expect(card).toContainText("Sharing is off");
    await capture(page, "admin-off", true);
    await card.getByRole("button", { name: "Share trip recap" }).click();
    await expect(recapLink).toHaveAttribute("href", /^\/recap\/[a-f0-9]{64}$/);
    await expect(card.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
    const link = (await recapLink.getAttribute("href"))!;
    await capture(page, "admin-on", true);

    await member.reload();
    await expect(member.getByRole("heading", { name: "Settlement plan" })).toBeVisible();
    await expect(member.getByRole("heading", { name: "Share recap" })).toHaveCount(0);
    expect(await publicContext.cookies()).toEqual([]);
    const response = await publicPage.goto(link);
    expect(response?.status()).toBe(200);
    expect(response?.headers()["cache-control"]).toContain("no-store");
    expect(response?.headers()["x-robots-tag"]).toContain("noindex");
    await expect(publicPage.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(publicPage.getByRole("heading", { name: "Rajasthan Road Trip" })).toBeVisible();
    await expect(publicPage.getByText("Delhi → Udaipur")).toBeVisible();
    await expect(publicPage.getByText("Riya → Aman")).toBeVisible();
    await expect(publicPage.getByText("100% of total", { exact: false })).toBeVisible();
    await expect(publicPage.getByRole("heading", { name: "Spend history" })).toBeVisible();
    await expect(publicPage.getByText("Courtyard stay")).toBeVisible();
    await expect(publicPage.getByText("Aman paid · Equal split: Aman ₹800.00, Riya ₹800.00")).toBeVisible();
    const html = await response!.text();
    for (const forbidden of [
      upi,
      "upi://",
      "tripsplit_session",
      "session_token",
      "join_code",
      invite,
      invite.split("/").at(-1)!,
      sessionToken,
    ]) {
      expect(html).not.toContain(forbidden);
    }
    await capture(publicPage, "public-recap");
    // PDF export uses the browser print dialog. Check the button and the print layout.
    await expect(publicPage.getByRole("button", { name: "Download PDF" })).toBeVisible();
    await publicPage.emulateMedia({ media: "print" });
    await expect(publicPage.getByRole("button", { name: "Download PDF" })).toBeHidden();
    if (process.env.TRIPSPLIT_PDF_OUT && info.project.name === "desktop") {
      await publicPage.pdf({ path: process.env.TRIPSPLIT_PDF_OUT, format: "A4", printBackground: true });
    }
    await publicPage.emulateMedia({ media: "screen" });

    await card.getByRole("button", { name: "Turn off sharing" }).click();
    await expect(card).toContainText("Sharing is off");
    for (const url of ["/recap/invalid", link]) {
      const missing = await publicPage.goto(url);
      expect(missing?.status()).toBe(404);
      expect(missing?.headers()["cache-control"]).toContain("no-store");
      expect(missing?.headers()["x-robots-tag"]).toContain("noindex");
      await expect(publicPage.getByRole("heading", { name: "This recap is not available" })).toBeVisible();
    }
    await capture(publicPage, "not-available");
  } finally {
    await Promise.all([memberContext.close(), publicContext.close()]);
  }
});
