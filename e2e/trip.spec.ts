import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type BrowserContext, type Page, type TestInfo } from "@playwright/test";

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function capture(page: Page, name: string, info: TestInfo) {
  const root = process.env.TRIPSPLIT_SCREENSHOTS;
  if (!root) return;
  const folder = path.join(root, info.project.name);
  await mkdir(folder, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: path.join(folder, `${name}.jpg`),
    fullPage: true,
    mask: [page.locator(".invite code")],
    maskColor: "#44321c",
    scale: "css",
    type: "jpeg",
    quality: 90,
    animations: "disabled",
  });
}

function section(page: Page, name: string) {
  return page.getByRole("navigation", { name: "Trip sections" }).getByRole("button", { name, exact: true });
}

async function refreshOnFocus(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

async function openExpense(page: Page, title: string, amount: string, date?: string) {
  await section(page, "Expenses").click();
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Amount (₹)", { exact: true }).fill(amount);
  if (date) await page.getByLabel("Expense date", { exact: true }).fill(date);
}

async function addStop(page: Page, name: string) {
  await page.getByRole("button", { name: "Add stop" }).click();
  await page.getByLabel("Stop name").fill(name);
  await page.getByLabel("Stay duration").fill("1 day");
  await page.getByRole("button", { name: "Save stop" }).click();
  await expect(page.getByRole("article", { name, exact: true })).toBeVisible();
}

test("fresh trip from invite joins to persisted close analysis", async ({ page, browser, baseURL }, info) => {
  const contexts: BrowserContext[] = [];
  const start = day(-2);
  const end = day(3);
  const tripName = "Rajasthan Road Trip";

  async function guest(url: string, name: string, code?: string, screenshot?: string) {
    const context = await browser.newContext({ baseURL, viewport: page.viewportSize() ?? undefined });
    contexts.push(context);
    const member = await context.newPage();
    await member.goto(url);
    const form = member.locator("form").filter({ has: member.getByRole("heading", { name: "Join a trip" }) });
    if (code) await form.getByLabel("Trip code").fill(code.toLowerCase());
    else await expect(form.getByLabel("Trip code")).toHaveValue(/^[A-F0-9]{12}$/);
    if (screenshot) await capture(member, screenshot, info);
    await form.getByLabel("Your name").fill(name);
    await form.getByRole("button", { name: "Join", exact: true }).click();
    await expect(member).toHaveURL(/\/trip$/);
    return member;
  }

  try {
    await page.goto("/");
    await expect(page.getByRole("link", { name: /View the demo trip/ })).toHaveAttribute("href", "/demo");
    await capture(page, "01-home", info);
    const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a trip" }) });
    await create.getByRole("button", { name: "Create trip" }).click();
    await expect(create.getByRole("alert")).toHaveText("Complete all required fields.");
    for (const name of ["Trip name", "Origin", "Destination", "Start date", "End date", "Your name"]) {
      await expect(create.getByLabel(name)).toHaveAttribute("required", "");
    }
    await create.getByLabel("Trip name").fill(tripName);
    await create.getByLabel("Origin").fill("Delhi");
    await create.getByLabel("Destination").fill("Udaipur");
    await create.getByLabel("Start date").fill(start);
    await create.getByLabel("End date").fill(end);
    await create.getByLabel("Your name").fill("Aman");
    await create.getByRole("button", { name: "Create trip" }).click();
    await expect(page).toHaveURL(/\/trip$/);
    await expect(page.getByRole("heading", { name: tripName })).toBeVisible();
    const session = (await page.context().cookies()).find((cookie) => cookie.name === "tripsplit_session");
    expect(session?.httpOnly).toBe(true);
    expect(session?.sameSite).toBe("Lax");
    if (baseURL?.startsWith("https://")) expect(session?.secure).toBe(true);

    const invite = await page.getByRole("link", { name: "Invite link" }).getAttribute("href");
    expect(invite).toMatch(/^\/join\/[A-F0-9]{12}$/);
    const code = invite!.split("/").pop()!;
    await expect(page.locator("code")).toHaveText(code);
    const linkMember = await guest(invite!, "Riya", undefined, "02-invite");
    const codeMember = await guest("/", "Karan", code);
    await expect(section(linkMember, "Settings")).toHaveCount(0);
    await expect(section(linkMember, "Close")).toHaveCount(0);

    await section(page, "Members").click();
    await refreshOnFocus(page);
    const riya = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Riya", exact: true }) });
    await expect(riya).toBeVisible();

    await openExpense(page, "Train to Jaipur", "102.01");
    await expect(page.getByLabel("Expense date")).toHaveValue(day(0));
    await page.getByText("transport", { exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "Riya", exact: true })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Karan", exact: true })).toBeChecked();
    const equalShares = page.getByRole("group", { name: "Participants" });
    await expect(equalShares.getByText("₹34.00", { exact: true })).toHaveCount(2);
    await expect(equalShares.getByText("₹34.01", { exact: true })).toHaveCount(1);
    await capture(page, "stage-4-expense-equal", info);
    await page.getByRole("button", { name: "Save expense" }).click();
    const train = page.getByRole("button", { name: /Train to Jaipur/ });
    await expect(train).toContainText("₹102.01");
    await expect(train).toContainText("Your share");
    await expect(train).toContainText("EQUAL · 3");

    await openExpense(page, "Bazaars", "50.50");
    await page.getByText("shopping", { exact: true }).click();
    await page.getByText("Exact amounts", { exact: true }).click();
    await expect(page.getByLabel("Share for Aman (₹)")).toHaveValue("");
    await page.getByLabel("Share for Aman (₹)").fill("23.50");
    await page.getByLabel("Share for Riya (₹)").fill("20.00");
    await page.getByLabel("Share for Karan (₹)").fill("6.00");
    await expect(page.getByText("₹1.00 still to assign", { exact: true })).toBeVisible();
    await expect(page.getByText("₹49.50 of ₹50.50", { exact: true })).toBeVisible();
    await capture(page, "stage-4-expense-exact", info);
    await expect(page.getByRole("button", { name: "Save expense" })).toBeDisabled();
    await page.getByLabel("Share for Karan (₹)").fill("8.00");
    await expect(page.getByText(/₹1.00 over/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Save expense" })).toBeDisabled();
    await page.getByLabel("Share for Karan (₹)").fill("7.00");
    await expect(page.getByText("₹50.50 of ₹50.50", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Save expense" }).click();
    const bazaars = page.getByRole("button", { name: /Bazaars/ });
    await expect(bazaars).toContainText("shopping");
    await expect(bazaars).toContainText("EXACT · 3");

    const late = await guest(invite!, "Neha");
    await refreshOnFocus(page);
    await expect(page.locator(".travellers")).toContainText("Neha");
    await openExpense(page, "Early breakfast", "12.00", start);
    const participants = page.getByRole("group", { name: "Participants" });
    const neha = participants.locator(".participant").filter({ hasText: "Neha" });
    const aman = participants.locator(".participant").filter({ hasText: "Aman" });
    await expect(page.getByText(/Members who joined later/)).toBeVisible();
    await expect(neha).toContainText("Ineligible · joined");
    await expect(neha.getByRole("checkbox", { name: "Include anyway" })).not.toBeChecked();
    await expect(page.getByRole("button", { name: "Save expense" })).toBeDisabled();
    await aman.getByLabel("Include anyway").check();
    await neha.getByLabel("Include anyway").check();
    await page.getByRole("button", { name: "Save expense" }).click();
    await page.getByRole("button", { name: /Early breakfast/ }).click();
    const detail = page.getByRole("region", { name: "Expense detail" });
    await expect(detail.getByText(/Neha/)).toContainText("Included by override");
    await detail.getByRole("button", { name: "Edit expense" }).click();
    await page.getByLabel("Notes").fill("Breakfast before check-in");
    await page.getByRole("button", { name: "Save expense" }).click();
    await expect(detail).toContainText("Breakfast before check-in");
    await detail.getByRole("button", { name: "Done" }).click();
    await openExpense(late, "Ineligible override check", "12.00", start);
    await expect(late.getByText(/Ineligible · joined/)).toHaveCount(4);
    await expect(late.getByLabel("Include anyway")).toHaveCount(0);
    await late.getByRole("button", { name: "Cancel" }).click();

    await section(page, "Route").click();
    await addStop(page, "Delhi");
    await addStop(page, "Jaipur");
    await addStop(page, "Udaipur");
    await page.getByRole("button", { name: "Move Udaipur up" }).click();
    await expect(page.locator(".itinerary article").nth(1)).toHaveAttribute("aria-label", "Udaipur");
    await page.getByRole("button", { name: "Move Udaipur down" }).click();
    await expect(page.locator(".itinerary article").nth(2)).toHaveAttribute("aria-label", "Udaipur");
    const leg = page.getByLabel("Travel mode to Jaipur");
    await expect(leg.getByRole("option")).toHaveText(["car", "bus", "train", "flight", "bike", "walk"]);
    await leg.selectOption("train");
    await page.locator(".leg-form").filter({ has: leg }).getByRole("button", { name: "Save mode" }).click();
    const editJaipur = page
      .getByRole("article", { name: "Jaipur", exact: true })
      .getByRole("button", { name: "Edit stop" });
    await editJaipur.click();
    await page.getByRole("button", { name: "Save stop" }).click();
    await expect(editJaipur).toBeEnabled();
    await expect(page.getByText(/Updated by someone else/)).toHaveCount(0);
    await expect(leg).toHaveValue("train");

    await section(linkMember, "Route").click();
    await refreshOnFocus(linkMember);
    await expect(linkMember.getByLabel("Travel mode to Jaipur")).toHaveValue("train");
    const editDelhi = (owner: Page) =>
      owner.getByRole("article", { name: "Delhi", exact: true }).getByRole("button", { name: "Edit stop" });
    await editDelhi(linkMember).click();
    await linkMember.getByLabel("Notes").fill("Stale edit");
    await editDelhi(page).click();
    await page.getByLabel("Notes").fill("Meet at the station");
    await page.getByRole("button", { name: "Save stop" }).click();
    await expect(page.getByRole("article", { name: "Delhi", exact: true })).toContainText("Meet at the station");
    await linkMember.getByRole("button", { name: "Save stop" }).click();
    await expect(linkMember.getByRole("status")).toHaveText("Updated by someone else — refreshed");
    await expect(linkMember.getByRole("article", { name: "Delhi", exact: true })).toContainText("Meet at the station");
    await expect(linkMember.getByText("Stale edit")).toHaveCount(0);
    await addStop(page, "Amber");
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .getByRole("article", { name: "Amber", exact: true })
      .getByRole("button", { name: "Remove stop" })
      .click();
    await expect(page.getByRole("article", { name: "Amber", exact: true })).toHaveCount(0);
    await capture(page, "04-trip-route", info);

    await linkMember.getByRole("button", { name: "Switch trip" }).click();
    await expect(linkMember).toHaveURL(/\/$/);
    expect((await linkMember.context().cookies()).some((cookie) => cookie.name === "tripsplit_session")).toBe(false);
    await linkMember.goto("/trip");
    await expect(linkMember).toHaveURL(/\/$/);
    await section(codeMember, "Members").click();
    codeMember.once("dialog", (dialog) => dialog.accept());
    await codeMember.getByRole("button", { name: "Leave trip" }).click();
    await expect(codeMember).toHaveURL(/\/$/);
    expect((await codeMember.context().cookies()).some((cookie) => cookie.name === "tripsplit_session")).toBe(false);

    await section(page, "Members").click();
    await refreshOnFocus(page);
    const karan = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Karan", exact: true }) });
    await expect(karan).toContainText("Left");
    await expect(riya).not.toContainText("Left");
    await capture(page, "05-trip-members", info);

    await section(page, "Expenses").click();
    const joinDivider = page.getByText(/joined on .*Earlier entries count for them only if an admin included them/);
    await expect(joinDivider).toContainText("Neha");
    await capture(page, "stage-4-ledger", info);
    await capture(page, "03-trip-expenses", info);
    await section(page, "Settings").click();
    await page.getByLabel("Trip name").fill(`${tripName} 2026`);
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("heading", { name: `${tripName} 2026` })).toBeVisible();
    await capture(page, "06-trip-settings", info);
    await section(page, "Close").click();
    await capture(page, "07-trip-close", info);
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Close trip", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Trip analysis" })).toBeVisible();
    await expect(page.getByRole("figure", { name: "By category" })).toContainText("shopping");
    await expect(page.getByRole("figure", { name: "By day" })).toContainText("₹");
    const table = page.getByRole("table", { name: "Who owes whom" });
    await expect(table.getByRole("columnheader")).toHaveText(["Traveller", "Paid", "Consumed", "Net"]);
    await expect(table.getByRole("rowheader", { name: "Aman" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Settlement plan" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Trip analysis" })).toBeVisible();
    await expect(page.getByText("₹164.51", { exact: true }).first()).toBeVisible();
    await expect(section(page, "Close")).toHaveCount(0);
    await capture(page, "08-trip-analysis", info);
  } finally {
    for (const context of contexts) await context.close();
  }
});

test("demo works without a cookie and exposes no mutation controls", async ({ page }, info) => {
  await page.goto("/demo");
  await expect(page.getByRole("heading", { name: "Rajasthan Trip", exact: true })).toBeVisible();
  await expect(page.getByText(/Demo snapshot —/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Trip analysis" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create your own trip", exact: true })).toHaveAttribute("href", "/");
  await expect(page.getByRole("button", { name: /Switch trip|Close trip|Add expense|Leave trip/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Invite link" })).toHaveCount(0);
  await capture(page, "09-demo", info);
  await section(page, "Route").click();
  await expect(page.getByRole("article", { name: "Udaipur", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Edit stop|Remove stop|Add stop/ })).toHaveCount(0);
  await section(page, "Members").click();
  await expect(page.getByRole("button", { name: /Mark left|Save role|Leave trip/ })).toHaveCount(0);
  await section(page, "Expenses").click();
  await page
    .getByRole("button", { name: /^Hotel/ })
    .first()
    .click();
  await expect(page.getByRole("region", { name: "Expense detail" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Edit expense|Delete expense/ })).toHaveCount(0);
});

test("missing Origin cannot create a trip and malformed sessions expire", async ({ page }) => {
  await page.goto("/");
  const origin = new URL(page.url()).origin;
  const create = page.locator("form").filter({ has: page.getByRole("heading", { name: "Create a trip" }) });
  await create.getByLabel("Trip name").fill("Rejected request");
  await create.getByLabel("Origin").fill("Delhi");
  await create.getByLabel("Destination").fill("Jaipur");
  await create.getByLabel("Start date").fill(day(0));
  await create.getByLabel("End date").fill(day(1));
  await create.getByLabel("Your name").fill("Aman");
  await page.route(
    (url) => url.origin === origin && url.pathname === "/",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const headers = await route.request().allHeaders();
      delete headers.origin;
      // Replay with the API client so Chromium cannot restore its own Origin header.
      const response = await page.request.post(route.request().url(), {
        headers,
        data: route.request().postDataBuffer() ?? undefined,
        maxRedirects: 0,
      });
      await route.fulfill({ response });
    },
  );
  await create.getByRole("button", { name: "Create trip" }).click();
  await expect(create.getByRole("alert")).toContainText("could not be completed");
  expect((await page.context().cookies()).some((cookie) => cookie.name === "tripsplit_session")).toBe(false);

  await page.context().addCookies([{ name: "tripsplit_session", value: "malformed", url: origin, httpOnly: true }]);
  await page.goto("/trip");
  await expect(page).toHaveURL(origin + "/");
  expect((await page.context().cookies()).some((cookie) => cookie.name === "tripsplit_session")).toBe(false);
});
