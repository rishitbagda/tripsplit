import { mkdir } from "node:fs/promises";
import path from "node:path";
import QRCode from "qrcode";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

test("UPI is available to the payer and admins for the unrecorded amount", async ({ page, browser, baseURL }, info) => {
  const contexts: BrowserContext[] = [];
  const trip = "Jaipur & Udaipur";
  const receiverName = "Riya & Co";
  const payerName = "Neha";
  const upiId = "riya.sample@demobank";
  const hint = `Ask ${receiverName} to add a UPI ID`;
  const plan = (owner: Page) =>
    owner.locator("section").filter({
      has: owner.getByRole("heading", { name: "Settlement plan", exact: true }),
    });
  const link = (owner: Page) => plan(owner).getByRole("link", { name: "Pay via UPI" });
  const qr = (owner: Page) => plan(owner).getByRole("img", { name: "UPI payment QR code" });
  const section = (owner: Page, name: string) =>
    owner.getByRole("navigation", { name: "Trip sections" }).getByRole("button", { name, exact: true });

  async function join(invite: string, name: string) {
    const context = await browser.newContext({ ...info.project.use, baseURL });
    contexts.push(context);
    const member = await context.newPage();
    await member.goto(invite);
    await member.getByLabel("Your name").fill(name);
    await member.getByRole("button", { name: "Join", exact: true }).click();
    await expect(member).toHaveURL(/\/trip$/);
    return member;
  }

  async function expense(title: string, paidBy: string, amount: string) {
    const titleField = page.getByLabel("Title", { exact: true });
    await expect(async () => {
      if (!(await titleField.isVisible())) await page.getByRole("button", { name: "Add expense", exact: true }).click();
      await expect(titleField).toBeVisible({ timeout: 750 });
    }).toPass({ timeout: 15_000 });
    await titleField.fill(title);
    await page.getByLabel("Amount (₹)", { exact: true }).fill(amount);
    await page.getByRole("group", { name: "Paid by" }).getByRole("radio", { name: paidBy, exact: true }).check();
    const participants = page.getByRole("group", { name: "Participants" });
    await expect(participants.getByRole("checkbox", { name: payerName, exact: true })).toBeChecked();
    for (const excluded of ["Aman", receiverName, "Karan", "Maya"]) {
      await participants.getByRole("checkbox", { name: excluded, exact: true }).uncheck();
    }
    await page.getByRole("button", { name: "Save expense" }).click();
    await expect(page.getByRole("button", { name: new RegExp(title) })).toBeVisible();
  }

  try {
    await page.goto("/");
    const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a trip" }) });
    await create.getByLabel("Trip name").fill(trip);
    await create.getByLabel("Origin").fill("Jaipur");
    await create.getByLabel("Destination").fill("Udaipur");
    await create.getByLabel("Start date").fill(new Date().toISOString().slice(0, 10));
    await create.getByLabel("End date").fill(new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
    await create.getByLabel("Your name").fill("Aman");
    await create.getByRole("button", { name: "Create trip" }).click();
    await expect(page).toHaveURL(/\/trip$/);
    const invite = (await page.getByRole("link", { name: "Invite link" }).getAttribute("href"))!;
    const receiver = await join(invite, receiverName);
    const payer = await join(invite, payerName);
    await join(invite, "Karan");
    const observer = await join(invite, "Maya");

    await page.reload();
    await expense("Courtyard stay", receiverName, "600.00");
    await expense("Lake taxi", "Karan", "240.00");
    await section(page, "Close").click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Close trip", exact: true }).click();
    await expect(plan(page).getByRole("listitem")).toHaveCount(2);

    await payer.reload();
    await expect(plan(payer).getByText(hint)).toBeVisible();
    await expect(link(payer)).toHaveCount(0);
    await expect(qr(payer)).toHaveCount(0);

    await receiver.reload();
    await section(receiver, "Members").click();
    const upiInput = receiver.getByLabel("UPI ID (optional)");
    const upload = receiver.getByLabel("Upload your UPI QR");
    const saved = receiver.getByRole("status").filter({ hasText: "UPI ID updated." });
    const prompt = receiver.getByRole("group", { name: `Use ${upiId} as your UPI ID?` });
    const fallback = receiver.getByRole("alert").filter({
      hasText: "Couldn't find a UPI ID in this image. You can type it instead.",
    });
    const qrImage = {
      name: "upi-test.png",
      mimeType: "image/png",
      buffer: await QRCode.toBuffer(`upi://pay?pa=${encodeURIComponent(upiId)}&pn=Riya+%26+Co&am=0.01&tn=ignored`, {
        width: 1536,
      }),
    };

    async function captureScan(state: "confirm" | "fallback") {
      const directory = process.env.TRIPSPLIT_STAGE6B_SCREENSHOTS;
      if (!directory) return;
      await mkdir(directory, { recursive: true });
      await receiver.evaluate(() => document.fonts.ready);
      await receiver.locator(".upi-settings").evaluate((element) => element.scrollIntoView({ block: "center" }));
      await receiver.screenshot({
        path: path.join(directory, `${info.project.name}-${state}.png`),
        scale: "css",
        animations: "disabled",
      });
    }

    await upload.setInputFiles({ name: "not-an-image.txt", mimeType: "text/plain", buffer: Buffer.from("test") });
    await expect(receiver.getByRole("alert").filter({ hasText: "Choose a PNG, JPEG or WebP image." })).toBeVisible();
    await upload.setInputFiles({ name: "large.png", mimeType: "image/png", buffer: Buffer.alloc(10_000_001) });
    await expect(
      receiver.getByRole("alert").filter({ hasText: "Choose an image that is 10 MB or smaller." }),
    ).toBeVisible();
    const blankImage = await receiver.evaluate(
      () => document.createElement("canvas").toDataURL("image/png").split(",")[1],
    );
    await upload.setInputFiles({ name: "blank.png", mimeType: "image/png", buffer: Buffer.from(blankImage, "base64") });
    await expect(fallback).toBeVisible();
    await expect(upiInput).toBeFocused();
    await upiInput.clear();
    await captureScan("fallback");
    await upiInput.fill("bad@1bank");
    await receiver.getByRole("button", { name: "Save UPI ID" }).click();
    await expect(receiver.getByRole("alert").filter({ hasText: "Enter a valid UPI ID" })).toBeVisible();
    await upiInput.fill("  riya.typed@demobank  ");
    await receiver.getByRole("button", { name: "Save UPI ID" }).click();
    await expect(saved).toBeVisible();
    await expect(upiInput).toHaveValue("riya.typed@demobank");
    await upiInput.clear();
    await receiver.getByRole("button", { name: "Save UPI ID" }).click();
    await expect(upiInput).toHaveValue("");
    await expect(saved).toBeVisible();
    await expect(upload).toBeEnabled();

    await upload.setInputFiles(qrImage);
    await expect(prompt).toBeVisible();
    await expect(prompt.getByText("Riya & Co")).toBeVisible();
    await expect(upiInput).toHaveValue("");
    await prompt.getByRole("button", { name: "Cancel" }).click();
    await expect(prompt).toHaveCount(0);
    await receiver.reload();
    await section(receiver, "Members").click();
    await expect(upiInput).toHaveValue("");

    await upload.setInputFiles(qrImage);
    await expect(prompt).toBeVisible();
    await captureScan("confirm");
    await expect(plan(payer).getByText(hint)).toBeVisible();
    await expect(link(payer)).toHaveCount(0);
    await prompt.getByRole("button", { name: "Confirm" }).click();
    await expect(saved).toBeVisible();
    await expect(upiInput).toHaveValue(upiId);
    await section(receiver, "Analysis").click();
    await expect(link(receiver)).toHaveCount(0);
    await expect(qr(receiver)).toHaveCount(0);

    const href =
      "upi://pay?pa=riya.sample%40demobank&pn=Riya%20%26%20Co&am=600.00&cu=INR&tn=Jaipur%20%26%20Udaipur%20settlement";
    await expect(link(payer)).toHaveAttribute("href", href, { timeout: 24_000 });
    await expect(plan(payer).getByText("Ask Karan to add a UPI ID")).toBeVisible();
    if (info.project.name === "desktop") {
      await expect(qr(payer)).toBeVisible();
      await expect(qr(payer)).toHaveAttribute("src", /^data:image\/png;base64,/);
    } else {
      await expect(qr(payer)).toHaveCount(0);
    }

    const screenshots = process.env.TRIPSPLIT_STAGE6_SCREENSHOTS;
    if (screenshots) {
      await mkdir(screenshots, { recursive: true });
      await payer.evaluate(() => document.fonts.ready);
      await plan(payer).evaluate((element) => element.scrollIntoView({ block: "center" }));
      await payer.screenshot({
        path: path.join(screenshots, `${info.project.name}-settlement.jpg`),
        scale: "css",
        type: "jpeg",
        quality: 94,
        animations: "disabled",
      });
    }

    await page.reload();
    await expect(link(page)).toHaveAttribute("href", href);
    await expect(plan(page).getByText("Ask Karan to add a UPI ID")).toBeVisible();
    if (info.project.name === "desktop") await expect(qr(page)).toBeVisible();
    await observer.reload();
    await expect(plan(observer).getByRole("listitem")).toHaveCount(2);
    await expect(link(observer)).toHaveCount(0);
    await expect(qr(observer)).toHaveCount(0);
    await expect(plan(observer).getByText(/to add a UPI ID/)).toHaveCount(0);

    const transfer = plan(payer)
      .getByRole("listitem")
      .filter({ hasText: `${payerName} → ${receiverName}` });
    await transfer.getByRole("button", { name: "Mark paid" }).click();
    await expect(transfer.getByLabel("Payment amount (₹)")).toHaveValue("600.00");
    await transfer.getByLabel("Payment amount (₹)").fill("250.01");
    await transfer.getByRole("button", { name: "Record payment" }).click();
    await expect(transfer.getByText("Part paid")).toBeVisible();
    await expect(link(payer)).toHaveAttribute("href", href.replace("am=600.00", "am=349.99"));

    await section(receiver, "Members").click();
    await upiInput.clear();
    await receiver.getByRole("button", { name: "Save UPI ID" }).click();
    await expect(receiver.getByRole("status").filter({ hasText: "UPI ID updated." })).toBeVisible();
    await receiver.reload();
    await section(receiver, "Members").click();
    await expect(upiInput).toHaveValue("");
    await payer.reload();
    await expect(plan(payer).getByText(hint)).toBeVisible();
    await expect(link(payer)).toHaveCount(0);

    await payer.goto("/demo");
    await expect(plan(payer)).toBeVisible();
    await expect(link(payer)).toHaveCount(0);
    await expect(qr(payer)).toHaveCount(0);
    await expect(plan(payer).getByText(/to add a UPI ID/)).toHaveCount(0);
    await section(payer, "Members").click();
    await expect(payer.getByLabel("UPI ID (optional)")).toHaveCount(0);
    await expect(payer.getByLabel("Upload your UPI QR")).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
