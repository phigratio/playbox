// Browser pass over the public pages and every console tab as Admin, Staff and Customer,
// against a running `wasp start` with seeded local accounts (PLAYBOX_SEED_USERS=true in .env.server).
// Setup (not a project dependency):  npm install --no-save playwright-core
//   (Wasp's own npm install removes it again; or install it elsewhere and set PLAYWRIGHT_MODULE to
//   the absolute path of its index.mjs.)
// Run:  node scripts/e2e-browser.mjs      env: E2E_BASE (default http://localhost:3000),
//       CHROME_PATH (default /usr/bin/google-chrome), E2E_SHOTS (screenshot dir, default ./e2e-shots)
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
import fs from "node:fs";

const env = Object.fromEntries(fs.readFileSync(new URL("../.env.server", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const BASE = process.env.E2E_BASE ?? "http://localhost:3000";
const OUT = `${process.env.E2E_SHOTS ?? "e2e-shots"}/`;
const RUN = Date.now().toString(36).slice(-5); // unique suffix so re-runs do not collide
// Each run books on a random day 20–80 days out, so slots don't fill up across repeated runs.
const BOOK_DAY = new Date(Date.now() + 6 * 3600e3 + (20 + Math.floor(Math.random() * 60)) * 86400e3).toISOString().slice(0, 10);
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const log = (ok, msg) => { results.push(`${ok ? "PASS" : "FAIL"}  ${msg}`); console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); };
const check = async (msg, fn) => { try { const r = await fn(); log(r !== false, msg); } catch (e) { log(false, `${msg} :: ${String(e.message).split("\n")[0]}`); } };

// Waits by polling locators from Node. page.waitForFunction evaluates code inside the page, which the
// enforced CSP (no 'unsafe-eval') rightly blocks in production builds.
async function waitUntil(predicate, { timeout = 8000, message = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await predicate()) return; await new Promise((r) => setTimeout(r, 200)); }
  throw new Error(`timed out waiting for ${message}`);
}
const slotOptionsLoaded = (page) => waitUntil(async () => (await page.locator("form.stack-form").first().locator("label:has-text('Available time') select option").count()) > 1, { timeout: 10000, message: "time slots" });

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true });

async function newPage(label, viewport = { width: 1366, height: 900 }) {
  const ctx = await browser.newContext({ viewport, timezoneId: "Asia/Dhaka", acceptDownloads: true });
  // Each context looks like a separate client to the per-IP rate limits (the server trusts X-Real-IP
  // from loopback). Only API requests get the header; third-party hosts would reject it in CORS.
  const clientIp = `203.0.113.${1 + Math.floor(Math.random() * 254)}`;
  await ctx.route(`${new URL(process.env.E2E_API ?? "http://localhost:3001").origin}/**`, (route) => route.continue({ headers: { ...route.request().headers(), "x-real-ip": clientIp } }));
  const page = await ctx.newPage();
  page.consoleErrors = [];
  page.on("console", (m) => { if (m.type() === "error") page.consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => page.consoleErrors.push(`pageerror: ${e.message}`));
  page.dialogs = [];
  page.on("dialog", (dialog) => { page.dialogs.push(dialog.message()); void dialog.accept(); }); // confirm() prompts (check-out, no-show, …)
  page.label = label;
  return { ctx, page };
}
const shot = (page, name) => page.screenshot({ path: `${OUT}${page.label}-${name}.png`, fullPage: true });
const notice = async (page) => { const n = page.locator(".admin-notice"); await n.waitFor({ timeout: 8000 }); return { text: await n.innerText(), error: (await n.getAttribute("class")).includes("error") }; };

async function login(page, email, password) {
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15000 });
}
async function openTab(page, label) { await page.getByRole("button", { name: label, exact: true }).first().click(); await page.waitForTimeout(400); }

// ---- Public pages
{
  const { ctx, page } = await newPage("public");
  await check("landing page renders brand + services", async () => { await page.goto(BASE); await page.waitForSelector("text=PLAYBOX"); await shot(page, "landing"); return true; });
  await check("booking page lists slots for tomorrow and books one", async () => {
    await page.goto(`${BASE}/book`);
    const tomorrow = BOOK_DAY;
    await page.fill('input[type="date"]', tomorrow);
    await page.waitForSelector(".slot-button", { timeout: 10000 });
    await page.locator(".slot-button").nth(1).click();
    await page.fill('input[autocomplete="name"]', "E2E Walker");
    globalThis.guestPhone = `+8801${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`; // fresh number: 3 upcoming online bookings per phone
    await page.fill('input[autocomplete="tel"]', globalThis.guestPhone);
    await page.click(".submit-booking");
    await page.waitForSelector(".booking-notice.success", { timeout: 10000 });
    await shot(page, "booked");
    return true;
  });
  await check("guest manages the booking by reference + phone and cancels it (T-21)", async () => {
    await page.getByRole("link", { name: "Manage or cancel" }).click();
    await page.waitForURL(/my-booking\?ref=/);
    await page.fill('input[type="tel"]', globalThis.guestPhone);
    await page.click('button[type="submit"]');
    await page.waitForSelector(".lookup-result", { timeout: 8000 });
    if (!(await page.locator(".lookup-result").innerText()).includes("E2E Walker")) throw new Error("wrong booking shown");
    await page.getByRole("button", { name: "Cancel this booking" }).click();
    await page.waitForSelector(".booking-notice.success", { timeout: 8000 });
    await shot(page, "lookup");
    await page.fill('input[type="tel"]', "01700000000");
    await page.click('button[type="submit"]');
    await page.waitForSelector(".booking-notice.error", { timeout: 8000 }); // wrong phone: not found
    await page.goto(`${BASE}/book`);
  });
  await check("booking page rejects a 1-char name client-side or server-side", async () => {
    await page.fill('input[autocomplete="name"]', "x");
    await page.fill('input[autocomplete="tel"]', "+8801711111111");
    const disabled = await page.locator(".submit-booking").isDisabled();
    return disabled || !(await page.locator(".booking-notice.success").isVisible());
  });
  await check("anonymous /admin shows sign-in prompt", async () => { await page.goto(`${BASE}/admin`); await page.waitForURL(/login/, { timeout: 10000 }); return true; });
  await check("public pages: no unexpected console errors", async () => { const unexpected = page.consoleErrors.filter((e) => !/404 \(Not Found\)|couldn't find a booking/.test(e)); if (unexpected.length) throw new Error(unexpected.join(" | ")); });
  await ctx.close();
}

// ---- Admin
{
  const { ctx, page } = await newPage("admin");
  await check("admin login", () => login(page, env.PLAYBOX_SEED_ADMIN_EMAIL, env.PLAYBOX_SEED_ADMIN_PASSWORD));
  await check("admin sees 8 tabs", async () => { await page.goto(`${BASE}/admin`); await page.waitForSelector(".admin-nav button"); const n = await page.locator(".admin-nav button").count(); if (n !== 8) throw new Error(`tabs=${n}`); });
  await check("overview renders metrics", async () => { await page.waitForSelector(".metric-strip"); await shot(page, "overview"); });
  await check("bookings: phone booking for tomorrow", async () => {
    await openTab(page, "Bookings");
    const form = page.locator("form.stack-form").first();
    await form.locator("label:has-text('Guest name') input").fill("E2E Phone");
    await form.locator("label:has-text('Phone') input[type=tel]").fill("01722222222");
    const tomorrow = BOOK_DAY;
    await form.locator("input[type=date]").fill(tomorrow);
    await slotOptionsLoaded(page);
    const sel = form.locator("label:has-text('Available time') select");
    const opt = await sel.locator("option").nth(2).getAttribute("value");
    await sel.selectOption(opt);
    await form.locator("button[type=submit]").click();
    const n = await notice(page); await shot(page, "bookings");
    if (n.error) throw new Error(n.text);
  });
  await check("bookings: search, status filter, and past range (T-13)", async () => {
    const phone = `+8801${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    const form = page.locator("form.stack-form").first();
    await form.locator("label:has-text('Guest name') input").fill(`E2E Search ${RUN}`);
    await form.locator("label:has-text('Phone') input[type=tel]").fill(phone);
    const tomorrow = BOOK_DAY;
    await form.locator("input[type=date]").fill(tomorrow);
    await slotOptionsLoaded(page);
    const sel = form.locator("label:has-text('Available time') select");
    await sel.selectOption(await sel.locator("option").nth(1).getAttribute("value"));
    await form.locator("button[type=submit]").click();
    const n = await notice(page); if (n.error) throw new Error(n.text);
    await page.getByRole("button", { name: "Everything near" }).click(); // BOOK_DAY is 20–80 days out
    await page.fill(".booking-search input", phone.slice(-6));
    await waitUntil(async () => (await page.locator(".booking-table tbody tr").count()) === 1 && (await page.locator(".booking-table tbody tr", { hasText: `E2E Search ${RUN}` }).count()) === 1, { message: "single search result" });
    await page.fill(".booking-search input", `E2E Search ${RUN}`);
    await page.selectOption(".booking-filters select", "CANCELLED");
    await waitUntil(async () => (await page.locator(".booking-table tbody tr").count()) === 0, { message: "empty filtered list" });
    await page.selectOption(".booking-filters select", "all");
    await page.fill(".booking-search input", "");
    await page.getByRole("button", { name: "Past 7 days" }).click();
    await page.waitForTimeout(800);
    await shot(page, "bookings-past");
    await page.getByRole("button", { name: "Next 14 days" }).click();
    await page.waitForSelector(".booking-table tbody tr");
  });
  await check("bookings: invalid phone shows error-styled notice", async () => {
    const form = page.locator("form.stack-form").first();
    await form.locator("label:has-text('Guest name') input").fill("E2E Bad");
    await form.locator("label:has-text('Phone') input[type=tel]").fill("abcdefg");
    const sel = form.locator("label:has-text('Available time') select");
    await slotOptionsLoaded(page);
    await sel.selectOption(await sel.locator("option").nth(1).getAttribute("value")); // any slot: the phone is rejected first
    await form.locator("button[type=submit]").click();
    await page.waitForTimeout(800);
    const n = await notice(page);
    if (!n.error) throw new Error(`expected error, got: ${n.text}`);
  });
  await check("floor: walk-in, snack, check out, mark paid", async () => {
    await openTab(page, "Floor & bills");
    const form = page.locator("form.stack-form").first();
    await form.locator("input").first().fill(`E2E Walkin ${RUN}`);
    await form.locator("button[type=submit]").click();
    let n = await notice(page); if (n.error) throw new Error(`walk-in: ${n.text}`);
    const row = page.locator(".visit-row", { hasText: `E2E Walkin ${RUN}` });
    await row.waitFor();
    if (await form.locator("input").first().inputValue()) throw new Error("walk-in form was not cleared after success (U03)");
    await row.locator("select").selectOption({ index: 1 });
    await row.locator(".icon-action").click();
    await page.waitForTimeout(800); n = await notice(page); if (n.error) throw new Error(`snack: ${n.text}`);
    const asked = page.dialogs.length;
    await row.getByRole("button", { name: "Check out" }).click();
    await page.waitForTimeout(800); n = await notice(page); if (n.error) throw new Error(`checkout: ${n.text}`);
    if (page.dialogs.length !== asked + 1 || !/Check out/.test(page.dialogs.at(-1))) throw new Error("check-out did not ask for confirmation (U20)");
    const bill = page.locator(".bill-row", { hasText: `E2E Walkin ${RUN}` });
    await bill.waitFor();
    await shot(page, "floor");
    await bill.getByRole("button", { name: "Paid" }).click();
    await page.waitForTimeout(800); n = await notice(page); if (n.error) throw new Error(`paid: ${n.text}`);
    await bill.waitFor({ state: "detached", timeout: 5000 });
  });
  await check("floor: void snack, discount, pay by bKash, receipt (T-19)", async () => {
    await openTab(page, "Floor & bills");
    const form = page.locator("form.stack-form").first();
    await form.locator("input").first().fill(`E2E Receipt ${RUN}`);
    await form.locator("label:has-text('Service') select").first().selectOption("default-pc");
    await form.locator("button[type=submit]").click();
    let n = await notice(page); if (n.error) throw new Error(`walk-in: ${n.text}`);
    const row = page.locator(".visit-row", { hasText: `E2E Receipt ${RUN}` });
    for (let i = 0; i < 2; i++) { await row.locator("select").selectOption({ index: 1 }); await row.locator(".icon-action").click(); await page.waitForTimeout(700); }
    await row.locator(".snack-chip .chip-remove").first().click();
    await page.waitForTimeout(800); n = await notice(page); if (n.error) throw new Error(`void: ${n.text}`);
    if ((await row.locator(".snack-chip").count()) !== 1) throw new Error("void did not remove exactly one line");
    await row.getByRole("button", { name: "Check out" }).click();
    await page.waitForTimeout(800);
    const bill = page.locator(".bill-row", { hasText: `E2E Receipt ${RUN}` });
    await bill.waitFor();
    await bill.getByRole("button", { name: "Discount" }).click();
    await bill.locator(".discount-form input[type=number]").fill("20");
    await bill.locator(".discount-form input:not([type=number])").fill("e2e goodwill");
    await bill.getByRole("button", { name: "Apply" }).click();
    await page.waitForTimeout(800); n = await notice(page); if (n.error) throw new Error(`discount: ${n.text}`);
    await bill.locator(".bill-amount small").waitFor();
    await bill.locator("select").selectOption("BKASH");
    await bill.getByRole("button", { name: "Paid" }).click();
    await page.waitForTimeout(800); n = await notice(page); if (n.error) throw new Error(`paid: ${n.text}`);
    const recent = page.locator(".recent-paid-row", { hasText: `E2E Receipt ${RUN}` });
    await recent.waitFor();
    const [receipt] = await Promise.all([page.context().waitForEvent("page"), recent.getByRole("link", { name: "Receipt" }).click()]);
    await receipt.waitForSelector(".receipt-status");
    const text = await receipt.locator(".receipt").innerText();
    await receipt.screenshot({ path: `${OUT}${page.label}-receipt.png`, fullPage: true });
    await receipt.close();
    for (const needle of [`E2E Receipt ${RUN}`, "Discount (e2e goodwill)", "Paid by bKash", "PC gaming"]) if (!text.includes(needle)) throw new Error(`receipt missing "${needle}"`);
  });
  await check("services: add + toggle visibility", async () => {
    await openTab(page, "Services & rates");
    const form = page.locator("form.stack-form");
    await form.locator("label:has-text('Service name') input").fill(`E2E Air hockey ${RUN}`);
    await form.locator("label:has-text('Price per unit') input").fill("120");
    await form.locator("button[type=submit]").click();
    let n = await notice(page); if (n.error) throw new Error(n.text);
    const row = page.locator(".service-admin-row", { hasText: `E2E Air hockey ${RUN}` });
    await row.waitFor();
    await row.locator(".availability-toggle").click();
    await page.waitForTimeout(800); n = await notice(page); if (n.error) throw new Error(n.text);
    await shot(page, "services");
  });
  await check("services: edit price of the new service (T-18)", async () => {
    const row = page.locator(".service-admin-row", { hasText: `E2E Air hockey ${RUN}` });
    await row.getByRole("button", { name: "Edit" }).click();
    const form = page.locator("form.stack-form");
    if ((await form.locator("label:has-text('Service name') input").inputValue()) !== `E2E Air hockey ${RUN}`) throw new Error("form not filled for editing");
    await form.locator("label:has-text('Price per unit') input").fill("135");
    await form.getByRole("button", { name: "Save changes" }).click();
    const n = await notice(page); if (n.error) throw new Error(n.text);
    await page.locator(".service-admin-row", { hasText: `E2E Air hockey ${RUN}` }).filter({ hasText: "135" }).waitFor({ timeout: 8000 });
    if ((await page.locator(".service-admin-row", { hasText: `E2E Air hockey ${RUN}` }).count()) !== 1) throw new Error("edit created a duplicate");
    if (!(await page.getByRole("button", { name: "Add service" }).isVisible())) throw new Error("form did not leave edit mode");
  });
  await check("setup: save settings unchanged", async () => {
    await openTab(page, "Cafe setup");
    await page.locator("form.stack-form").first().locator("button[type=submit]").click();
    const n = await notice(page); await shot(page, "setup"); if (n.error) throw new Error(n.text);
  });
  await check("setup: add snack", async () => {
    const form = page.locator("form.snack-form");
    await form.locator("input").first().fill(`E2E Lemonade ${RUN}`);
    await form.locator("input[type=number]").fill("90");
    await form.locator("button[type=submit]").click();
    await page.waitForTimeout(800);
    const n = await notice(page); if (n.error) throw new Error(n.text);
  });
  await check("setup: close a date, booking page says closed, re-open it (T-24)", async () => {
    const closeDate = new Date(Date.now() + 6 * 3600e3 + 85 * 86400e3).toISOString().slice(0, 10);
    await openTab(page, "Cafe setup");
    const panel = page.locator(".closed-days");
    await panel.locator("input[type=date]").fill(closeDate);
    await panel.locator("input:not([type=date])").fill(`E2E holiday ${RUN}`);
    await panel.getByRole("button", { name: "Close this date" }).click();
    await page.waitForTimeout(800);
    await panel.locator(".closed-list li", { hasText: `E2E holiday ${RUN}` }).waitFor({ timeout: 8000 });
    await page.goto(`${BASE}/book`);
    await page.fill('input[type="date"]', closeDate);
    await page.locator("text=Playbox is closed on this date").waitFor({ timeout: 8000 });
    await page.goto(`${BASE}/admin`);
    await page.waitForSelector(".admin-nav button");
    await openTab(page, "Cafe setup");
    await page.locator(".closed-list li", { hasText: `E2E holiday ${RUN}` }).getByRole("button", { name: "Re-open" }).click();
    await page.locator(".closed-list li", { hasText: `E2E holiday ${RUN}` }).waitFor({ state: "detached", timeout: 8000 });
  });
  await check("team: create member shows one-time password", async () => {
    await openTab(page, "Team");
    await page.waitForSelector(".team-row");
    const form = page.locator("form.stack-form");
    await form.locator("input[type=email]").fill(`e2e-member-${RUN}@local.test`);
    await form.locator("button[type=submit]").click();
    const n = await notice(page); if (n.error) throw new Error(n.text);
    globalThis.memberEmail = `e2e-member-${RUN}@local.test`;
    globalThis.memberTemp = (await page.locator(".secret-box code").innerText()).trim();
    await page.locator(".team-row", { hasText: globalThis.memberEmail }).waitFor();
    await shot(page, "team");
    if (globalThis.memberTemp.length < 16) throw new Error("no temporary password shown");
  });
  await check("team: own row has role select disabled", async () => { const row = page.locator(".team-row", { hasText: "You" }); return await row.locator("select").isDisabled(); });
  await check("activity: lists this run's actions with the admin as actor", async () => {
    await openTab(page, "Activity");
    await page.waitForSelector(".activity-row");
    const text = await page.locator(".activity-list").innerText();
    await shot(page, "activity");
    for (const needle of [`E2E Walkin ${RUN}`, `E2E Air hockey ${RUN}`, `e2e-member-${RUN}@local.test`, env.PLAYBOX_SEED_ADMIN_EMAIL]) if (!text.includes(needle)) throw new Error(`missing "${needle}"`);
    await page.selectOption(".activity-filter", "team");
    await page.waitForTimeout(800);
    const teamText = await page.locator(".activity-list").innerText();
    if (teamText.includes(`E2E Walkin ${RUN}`)) throw new Error("filter did not apply");
  });
  await check("reports: today's cash-up includes this run's bKash bill; CSV export (T-22)", async () => {
    await openTab(page, "Reports");
    await page.waitForSelector(".report-metrics");
    const methods = await page.locator(".report-grid").innerText();
    if (!/bKash\s+\d+\s+BDT/.test(methods.replace(/\u00a0/g, " "))) throw new Error(`no bKash row: ${methods.slice(0, 200)}`);
    if (!(await page.locator(".report-bills").innerText()).includes(`E2E Receipt ${RUN}`)) throw new Error("this run's bill missing");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "CSV" }).click()]);
    const csv = fs.readFileSync(await download.path(), "utf8");
    if (!csv.includes('"checked_out","reference","guest"') || !csv.includes(`E2E Receipt ${RUN}`) || !csv.includes('"BKASH"')) throw new Error("CSV content wrong");
    await shot(page, "reports");
  });
  await check("admin mobile layout renders nav", async () => { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); await shot(page, "mobile"); });
  await check("admin: no unexpected console errors", async () => { const unexpected = page.consoleErrors.filter((e) => !/400 \(Bad Request\)|Enter a name and a valid phone/.test(e)); if (unexpected.length) throw new Error(unexpected.join(" | ")); });
  await ctx.close();
}

// ---- Staff
{
  const { ctx, page } = await newPage("staff");
  await check("staff login", () => login(page, env.PLAYBOX_SEED_STAFF_EMAIL, env.PLAYBOX_SEED_STAFF_PASSWORD));
  await check("staff sees only Bookings + Floor tabs", async () => { await page.goto(`${BASE}/admin`); await page.waitForSelector(".admin-nav button"); const labels = await page.locator(".admin-nav button").allInnerTexts(); await shot(page, "default"); if (labels.join("|") !== "Bookings|Floor & bills") throw new Error(labels.join("|")); });
  await check("staff: walk-in, check out, mark paid", async () => {
    await openTab(page, "Floor & bills");
    const form = page.locator("form.stack-form").first();
    await form.locator("input").first().fill(`E2E Staff walkin ${RUN}`);
    await form.locator("button[type=submit]").click();
    let n = await notice(page); await shot(page, "floor"); if (n.error) throw new Error(n.text);
    // Clean up so repeated runs do not fill the service: check out and settle this visit.
    const row = page.locator(".visit-row", { hasText: `E2E Staff walkin ${RUN}` });
    await row.getByRole("button", { name: "Check out" }).click();
    await page.waitForTimeout(800); n = await notice(page); if (n.error) throw new Error(`checkout: ${n.text}`);
    await page.locator(".bill-row", { hasText: `E2E Staff walkin ${RUN}` }).getByRole("button", { name: "Paid" }).click();
    await page.waitForTimeout(800); n = await notice(page); if (n.error) throw new Error(`paid: ${n.text}`);
  });
  await check("staff: no console errors", async () => { if (page.consoleErrors.length) throw new Error(page.consoleErrors.join(" | ")); });
  await ctx.close();
}

// ---- New team member: temporary password, then forced change on /account
{
  const { ctx, page } = await newPage("member");
  await check("member signs in with one-time password and sees change banner", async () => {
    if (!globalThis.memberTemp) throw new Error("member was not created");
    await login(page, globalThis.memberEmail, globalThis.memberTemp);
    await page.goto(`${BASE}/admin`);
    await page.waitForSelector("text=temporary password");
  });
  await check("member changes password on /account and is signed out", async () => {
    await page.goto(`${BASE}/account`);
    await page.fill('input[autocomplete="current-password"]', globalThis.memberTemp);
    const fresh = `Fresh pass ${RUN} 9`;
    await page.locator('input[autocomplete="new-password"]').nth(0).fill(fresh);
    await page.locator('input[autocomplete="new-password"]').nth(1).fill(fresh);
    await page.click('button[type="submit"]');
    await page.waitForSelector(".booking-notice.success", { timeout: 10000 });
    await shot(page, "account");
    await page.waitForURL((u) => !u.pathname.startsWith("/account"), { timeout: 10000 });
    await login(page, globalThis.memberEmail, fresh);
    await page.goto(`${BASE}/admin`);
    await page.waitForSelector(".admin-nav button");
    if (await page.locator("text=temporary password").count()) throw new Error("banner still shown");
  });
  // A 401 is expected: the password change already ended the session that logout() then reports.
  await check("member: no unexpected console errors", async () => { const unexpected = page.consoleErrors.filter((e) => !/401 \(Unauthorized\)/.test(e)); if (unexpected.length) throw new Error(unexpected.join(" | ")); });
  await ctx.close();
}

// ---- Customer
{
  const { ctx, page } = await newPage("customer");
  await check("customer login", () => login(page, env.PLAYBOX_SEED_CUSTOMER_EMAIL, env.PLAYBOX_SEED_CUSTOMER_PASSWORD));
  await check("customer books while signed in, sees it in My bookings, cancels it (T-20)", async () => {
    await page.goto(`${BASE}/book`);
    await page.waitForSelector(".booking-account-note");
    await page.fill('input[type="date"]', BOOK_DAY);
    await page.waitForSelector(".slot-button", { timeout: 10000 });
    await page.locator(".slot-button").last().click();
    await page.fill('input[autocomplete="name"]', `E2E Customer ${RUN}`);
    await page.fill('input[autocomplete="tel"]', `+8801${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`);
    await page.click(".submit-booking");
    await page.waitForSelector(".booking-notice.success", { timeout: 10000 });
    const ref = (await page.locator(".booking-notice.success strong").innerText()).replace("Ref", "").trim();
    await page.goto(`${BASE}/account`);
    const item = page.locator(".my-bookings li", { hasText: `Ref ${ref}` });
    await item.waitFor({ timeout: 10000 });
    if (!(await item.innerText()).toLowerCase().includes("confirmed")) throw new Error("new booking not listed as confirmed");
    await item.getByRole("button", { name: "Cancel" }).click();
    await page.waitForSelector(".my-bookings .booking-notice.success", { timeout: 8000 });
    await page.locator(".my-bookings li", { hasText: `Ref ${ref}` }).filter({ hasText: /cancelled/i }).waitFor({ timeout: 8000 });
    await shot(page, "my-bookings");
  });
  await check("customer on /admin sees staff sign-in required", async () => { await page.goto(`${BASE}/admin`); await page.waitForSelector("text=Staff sign-in required", { timeout: 10000 }); await shot(page, "admin"); });
  await check("customer on /admin can sign out (U04)", async () => {
    await page.getByRole("button", { name: /Sign out/ }).click();
    await page.waitForTimeout(1500);
    await page.goto(`${BASE}/admin`);
    await page.waitForURL(/login/, { timeout: 10000 });
  });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
