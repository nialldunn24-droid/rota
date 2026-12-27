import { expect, test, type Page } from "@playwright/test";
import { PHOTO, one, passwordLogin, register, sql } from "./helpers";
import { stripePaid } from "./stripe-event";

/*
 * The five marketplace journeys, through the real screens. Stripe is stood in
 * for by a correctly signed webhook and GoCardless by its database effect
 * (activate_subscription, record_payment); no provider is contacted.
 */
test.describe.configure({ mode: "serial" });
const run = Date.now();
const CUSTOMER = `e2e.nora.${run}@example.com`, PARTNER = `e2e.partner.${run}@example.com`, PASSWORD = "e2e-local-password";
const LUCY = "00000000-0000-4000-a000-000000000014";
const PC = "SR1 3AA";

const answers: Record<string, (p: Page) => Promise<void>> = {
  "wheelie-bin-clean": async (p) => { await p.getByText("Every 4 weeks").click(); await p.getByText("Not sure").click(); },
  "window-cleaning": async (p) => { await p.getByText("Every 4 weeks").click(); await p.getByText("2 to 3 bed house").click(); await p.getByText("Yes", { exact: true }).first().click(); },
  "gutter-clearing": async (p) => { await p.getByText("Semi-detached").click(); await p.getByText("Two", { exact: true }).click(); await p.getByText("Front and rear").click(); },
  "lawn-mowing": async (p) => { await p.getByText("Just once").click(); await p.getByText("Small (up to 50").click(); await p.getByText("Front and rear").click(); await p.getByText("Cut recently").click(); await p.getByText("Put them in my garden bin").click(); },
};

/** Job and date steps of the booking wizard. */
async function jobAndDate(page: Page, slug: string, postcode: string) {
  await page.goto(`/services/${slug}/book?postcode=${encodeURIComponent(postcode)}`);
  await answers[slug]!(page);
  await page.getByRole("button", { name: "See your price" }).click();
  await expect(page.getByRole("heading", { name: /Pick a date|Who and when/ })).toBeVisible();
  const partner = page.locator("input[name=partner]");
  if ((await partner.count()) && !(await page.locator("input[name=partner]:checked").count())) await partner.first().check();
  await page.locator("label:has(input[name=date])").first().click();
  await page.getByRole("button", { name: "Continue" }).click();
}
async function homeAndSend(page: Page, first: boolean) {
  if (first) {
    await page.locator("#line1").fill("8 Fawcett Street");
    await page.locator("#town").fill("Sunderland");
    await page.locator("#phone").fill("07700 900321");
  }
  await page.getByRole("button", { name: "Review booking" }).click();
  await page.locator("#approve").check();
  await page.getByRole("button", { name: /^Request booking for £/ }).click();
  await page.waitForURL("**/account/bookings/**", { timeout: 10_000 });
  await expect(page.getByText("Request sent.")).toBeVisible();
  return new URL(page.url()).pathname.split("/").pop()!;
}
async function accept(page: Page, request: string) {
  await page.goto(`/operator/requests/${request}`);
  await expect(page.getByText("8 Fawcett Street")).toHaveCount(0);
  await page.getByRole("button", { name: /^Accept and earn/ }).click();
  await page.getByRole("button", { name: "Accept job" }).click();
  await expect(page.getByText(/You accepted\.|It's yours\./).first()).toBeVisible();
}
async function finishJob(page: Page, job: string) {
  await sql(`update jobs set service_date = uk_today() where id = $1`, [job]);
  await page.goto(`/operator/jobs/${job}`);
  await page.getByRole("button", { name: "Start job" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Take a photo/ }).click();
  await (await chooser).setFiles(PHOTO);
  await page.getByRole("button", { name: /Complete job/ }).click();
  await expect.poll(async () => (await one<{ status: string }>(`select status from jobs where id = $1`, [job])).status, { timeout: 20_000 }).toBe("completed");
}

const ids: Record<string, string> = {};
test("journey 1: one new customer books bins, windows and a gutter clear under one account", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.goto(`/services?postcode=${encodeURIComponent(PC)}`);
  await expect(page.getByRole("heading", { name: `Services at ${PC}` })).toBeVisible();
  await jobAndDate(page, "wheelie-bin-clean", PC);
  await page.getByRole("link", { name: "Create an account" }).click();
  await register(page, "Nora Quill", CUSTOMER, PASSWORD);
  // The email link returns to the booking with the answers kept.
  await page.waitForURL("**/services/wheelie-bin-clean/book**");
  ids.bins = await homeAndSend(page, true);
  await jobAndDate(page, "window-cleaning", PC); ids.windows = await homeAndSend(page, false);
  await jobAndDate(page, "gutter-clearing", PC); ids.gutter = await homeAndSend(page, false);

  const lucy = await (await browser.newContext()).newPage();
  await passwordLogin(lucy, "lucy@rota.test", "/operator");
  for (const id of [ids.bins, ids.windows, ids.gutter]) await accept(lucy, id!);

  // Nothing is confirmed until the providers say so.
  await page.goto(`/account/bookings/${ids.gutter}`);
  await expect(page.getByRole("button", { name: /^Pay £/ })).toBeVisible();
  await page.goto(`/account/bookings/${ids.bins}`);
  await expect(page.getByRole("button", { name: "Set up Direct Debit" })).toBeVisible();
  for (const id of [ids.bins, ids.windows]) {
    const s = await one<{ id: string }>(`select id from subscriptions where request_id = $1`, [id]);
    await sql(`select activate_subscription($1, $2)`, [s.id, `MD_E2E_${run}`]);
  }
  const o = await one<{ id: string; price: string }>(`select id, price_pence::text as price from service_orders where request_id = $1`, [ids.gutter]);
  expect((await stripePaid(o.id, Number(o.price), `${run}`, "whsec_wrong")).status).toBe(400);
  expect(await one(`select status from service_orders where id = $1`, [o.id])).toEqual({ status: "awaiting_payment" });
  expect((await stripePaid(o.id, Number(o.price), `${run}`)).status).toBe(200);
  await stripePaid(o.id, Number(o.price), `${run}`);
  expect(await one(`select count(*)::int as n from payment_transactions where service_order_id = $1`, [o.id])).toEqual({ n: 1 });

  await page.goto("/account/my-services");
  for (const name of ["Wheelie bin cleaning", "Window cleaning"]) await expect(page.getByRole("heading", { name })).toBeVisible();
  await page.goto("/account/bookings");
  await expect(page.getByText("Gutter clearing")).toBeVisible();
  expect(await one(`select count(distinct customer_id)::int as c, count(*)::int as n from booking_requests where id = any($1)`, [[ids.bins, ids.windows, ids.gutter]])).toEqual({ c: 1, n: 3 });
});

test("journey 2: a new partner applies, waits, is approved by an admin, then takes and finishes a job", async ({ page, browser }) => {
  test.setTimeout(150_000);
  await page.goto("/register?next=/partners/apply");
  await register(page, "Pat Moss", PARTNER, PASSWORD);
  await page.waitForURL("**/partners/apply**");
  const fill = async (v: Record<string, string>) => { for (const [k, x] of Object.entries(v)) await page.locator(`#${k}`).fill(x); };
  await page.locator("#legal_form").selectOption("sole_trader");
  await fill({ business_name: "Moss Exterior", contact_name: "Pat Moss", contact_phone: "07700 900654", address_line1: "2 High Street", town: "Gateshead", description: "Windows and gutters across Gateshead, with our own ladders." });
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.waitForURL("**step=services**");
  for (const [name, price] of [["Window cleaning", "18"], ["Gutter clearing", null]] as const) {
    const row = page.locator("details", { has: page.locator("summary", { hasText: name }) });
    await row.locator("summary").click();
    if (price) await row.locator("input[name=base]").fill(price);
    await row.getByRole("button", { name: `Add ${name.toLowerCase()}` }).click();
    await expect(row.locator("summary").getByText("Add", { exact: true })).toHaveCount(0);
  }
  await page.goto("/partners/apply?step=coverage");
  await page.locator("#codes").fill("NE8, NE9");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.waitForURL("**step=availability**");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.waitForURL("**step=documents**");
  for (const li of await page.locator("li:has(input[type=file])").all()) {
    await li.locator("input[type=file]").setInputFiles(PHOTO);
    if (await li.locator("input[type=date]").count()) await li.locator("input[type=date]").fill("2030-01-31");
    await li.getByRole("button", { name: "Upload" }).click();
    await expect(li.getByText("Review", { exact: true })).toBeVisible();
  }
  await page.goto("/partners/apply?step=review");
  await page.locator("#terms").check();
  await page.getByRole("button", { name: "Send application" }).click();
  await expect(page.getByText("Application sent.")).toBeVisible();
  const me = await one<{ id: string }>(`select id from profiles where email = $1`, [PARTNER]);
  // Not bookable while pending.
  expect(await sql(`select 1 from partner_services where operator_id = $1 and status = 'approved'`, [me.id])).toHaveLength(0);

  // Journey 4, first half: an admin checks the documents and approves.
  const admin = await (await browser.newContext()).newPage();
  await passwordLogin(admin, "ops@rota.test", "/admin");
  await expect(admin.getByText("Moss Exterior has applied.")).toBeVisible();
  await admin.goto(`/admin/operators/${me.id}`);
  const checks = await admin.locator("details:has(button[value=verified])").count();
  expect(checks).toBeGreaterThan(1);
  for (let i = 0; i < checks; i++) {
    const d = admin.locator("details:has(button[value=verified])").nth(i);
    await d.locator("summary").click();
    await Promise.all([admin.waitForResponse((r) => r.request().method() === "POST"), d.getByRole("button", { name: "Verified" }).click()]);
    await admin.waitForLoadState("networkidle");
    await admin.goto(`/admin/operators/${me.id}`);
  }
  await admin.getByRole("button", { name: "Approve partner" }).click();
  await admin.waitForURL("**ok=**");
  expect(await one(`select count(*)::int as n from partner_services where operator_id = $1 and status = 'approved'`, [me.id])).toEqual({ n: 2 });

  // A customer in the new area can now book; the partner receives it, accepts and finishes it.
  const c = await (await browser.newContext()).newPage();
  await passwordLogin(c, CUSTOMER, "/account", PASSWORD);
  await jobAndDate(c, "gutter-clearing", "NE9 5AA");
  await c.locator("#line1").fill("8 Fawcett Street"); await c.locator("#town").fill("Gateshead");
  const id = await homeAndSend(c, false);
  await accept(page, id);
  const o = await one<{ id: string; price: string }>(`select id, price_pence::text as price from service_orders where request_id = $1`, [id]);
  await stripePaid(o.id, Number(o.price), `${run}b`);
  const job = await one<{ id: string; operator_id: string }>(`select id, operator_id from jobs where service_order_id = $1`, [o.id]);
  expect(job.operator_id).toBe(me.id);
  await finishJob(page, job.id);
  await page.goto("/operator/earnings");
  await expect(page.getByText("Gutter clearing").first()).toBeVisible();
});

test("journey 3: a lawn request goes to every suitable partner, one accepts, and earnings are right", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await passwordLogin(page, CUSTOMER, "/account", PASSWORD);
  await jobAndDate(page, "lawn-mowing", "DH1 1QH");
  await page.locator("#line1").fill("8 Fawcett Street"); await page.locator("#town").fill("Durham");
  const id = await homeAndSend(page, false);
  const offers = await sql<{ operator_id: string }>(`select operator_id from booking_offers where request_id = $1`, [id]);
  expect(offers.map((o) => o.operator_id).sort()).toEqual(["00000000-0000-4000-a000-000000000013", LUCY]);
  const sean = await (await browser.newContext()).newPage();
  await passwordLogin(sean, "sean@rota.test", "/operator");
  await sean.goto("/operator/requests");
  await expect(sean.getByText("Lawn mowing").first()).toBeVisible();
  await accept(sean, id);
  expect(await sql(`select 1 from booking_offers where request_id = $1 and status = 'accepted'`, [id])).toHaveLength(1);
  expect(await sql(`select 1 from booking_offers where request_id = $1 and status = 'offered'`, [id])).toHaveLength(0);
  const o = await one<{ id: string; price: string }>(`select id, price_pence::text as price from service_orders where request_id = $1`, [id]);
  await stripePaid(o.id, Number(o.price), `${run}c`);
  await page.goto(`/account/bookings/${id}`);
  await expect(page.getByText("Confirmed").first()).toBeVisible();
  const job = await one<{ id: string }>(`select id from jobs where service_order_id = $1`, [o.id]);
  await finishJob(sean, job.id);
  const e = await one<{ g: number; p: number; r: number; bps: number }>(`select j.gross_value_pence::int g, e.operator_share_pence::int p, e.platform_share_pence::int r, j.commission_bps bps from jobs j join operator_earnings e on e.job_id = j.id where j.id = $1`, [job.id]);
  expect(e.g).toBe(Number(o.price));
  expect(e.r).toBe(Math.round((e.g * e.bps) / 10000));
  expect(e.p + e.r).toBe(e.g);
  // The customer reviews the visit and reports a problem, which holds the partner's pay.
  await page.goto(`/account/bookings/${id}`);
  await page.locator("label:has(input[name=rating][value='5'])").click();
  await page.getByRole("button", { name: "Leave review" }).click();
  await expect(page.getByText("5 out of 5").or(page.getByLabel(/5 out of 5/)).first()).toBeAttached();
  await page.goto(`/account/help/new?booking=${id}&visit=${job.id}`);
  await page.locator("#body").fill("The edges by the fence were missed.");
  await page.getByRole("button", { name: "Send to ROTA" }).click();
  await expect.poll(async () => (await sql(`select 1 from support_tickets where job_id = $1`, [job.id])).length).toBe(1);
});

test("journey 4: an admin sets a commission, sees the booking, answers the case and checks revenue", async ({ page }) => {
  await passwordLogin(page, "ops@rota.test", "/admin");
  await expect(page.getByText("ROTA revenue").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Lawn mowing" })).toBeVisible();
  const lawn = await one<{ id: string }>(`select id from service_products where slug = 'lawn-mowing'`);
  await page.goto(`/admin/services/${lawn.id}`);
  await page.getByLabel("Rate (%)").fill("20");
  await page.getByRole("button", { name: "Save rate" }).click();
  await page.waitForURL("**ok=**");
  expect(await one(`select commission_for($1, $2) as bps`, [lawn.id, LUCY])).toEqual({ bps: 2000 });
  // Work already done keeps its rate.
  expect(await one(`select max(commission_bps) as bps from jobs where product_id = $1 and status = 'completed'`, [lawn.id])).toEqual({ bps: 2500 });
  await page.goto("/admin/bookings");
  await page.locator("tr", { hasText: "Lawn mowing" }).first().getByRole("link").first().click();
  await expect(page.getByText("Nora Quill").first()).toBeVisible();
  await page.goto("/admin/tickets");
  await page.locator("main a[href^='/admin/tickets/']").first().click();
  await expect(page.getByText("The edges by the fence were missed.")).toBeVisible();
  await page.locator("textarea").first().fill("Sorry about that. We've asked Sean to go back.");
  await page.locator("form:has(textarea) button").first().click();
  await expect.poll(async () => (await sql(`select 1 from support_ticket_messages where body like 'Sorry about that%'`)).length).toBe(1);
});

test("journey 5: visits repeat without duplicates, each is paid once, and the customer can manage the plan", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const sub = await one<{ id: string; customer_id: string }>(`select id, customer_id from subscriptions where request_id = $1`, [ids.windows]);
  const dates = async () => (await sql<{ d: string }>(`select service_date::text d from jobs where subscription_id = $1 and status = 'scheduled' order by 1`, [sub.id])).map((x) => x.d);
  const before = await dates();
  expect(before.length).toBeGreaterThan(1);
  expect((Date.parse(before[1]!) - Date.parse(before[0]!)) / 86400_000).toBe(28);
  const cron = () => fetch("http://localhost:3000/api/cron/daily", { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  for (let i = 0; i < 2; i++) expect((await cron()).status).toBe(200);
  const after = await dates();
  expect(new Set(after).size).toBe(after.length);
  expect(after.slice(0, before.length)).toEqual(before);

  const lucy = await (await browser.newContext()).newPage();
  await passwordLogin(lucy, "lucy@rota.test", "/operator");
  const job = await one<{ id: string; g: string }>(`select id, gross_value_pence::text g from jobs where subscription_id = $1 and status = 'scheduled' order by service_date limit 1`, [sub.id]);
  await finishJob(lucy, job.id);
  expect(await sql(`select 1 from background_tasks where dedupe_key like '%' || $1`, [job.id])).not.toHaveLength(0);
  for (const st of ["pending", "confirmed", "confirmed"]) await sql(`select record_payment('gocardless', $1, $2::payment_status, $3, $4, $5, null, uk_today(), null, 'Window cleaning', $6)`, [`PM_E2E_${run}`, st, job.g, sub.customer_id, sub.id, job.id]);
  expect(await one(`select count(*)::int n from payment_transactions where job_id = $1`, [job.id])).toEqual({ n: 1 });
  expect(await one(`select count(*)::int n from operator_earnings where job_id = $1`, [job.id])).toEqual({ n: 1 });

  await passwordLogin(page, CUSTOMER, "/account", PASSWORD);
  await page.goto(`/account/bookings/${ids.windows}`);
  await page.getByRole("button", { name: "Skip" }).first().click();
  await page.getByRole("button", { name: "Skip visit" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Cancel service" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel service" }).click();
  await expect.poll(async () => (await one<{ status: string }>(`select status from subscriptions where id = $1`, [sub.id])).status).toBe("cancelled");
  // The other service is untouched.
  expect(await one(`select status from subscriptions where request_id = $1`, [ids.bins])).toEqual({ status: "active" });
});
