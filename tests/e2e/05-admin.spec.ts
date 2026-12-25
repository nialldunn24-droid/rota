import { expect, test } from "@playwright/test";
import { login, one, sql } from "./helpers";

test.describe("admin", () => {
  test("customers and operators cannot reach the admin console", async ({ page }) => {
    await login(page, "sarah@rota.test");
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login\?error=forbidden/);
    const csv = await page.request.get("/admin/payments/export");
    expect([302, 303, 307, 403]).toContain(csv.status());
  });

  test("bulk bank-holiday reschedule: preview, apply with messages, then undo", async ({ page }) => {
    const r = await one<{ service_date: string; template: string; name: string; n: string }>(
      `select r.service_date::text, r.route_template_id as template, rt.name, count(j.id)::text as n
         from routes r join route_templates rt on rt.id = r.route_template_id join jobs j on j.route_id = r.id and j.status = 'scheduled'
        where r.service_date > uk_today() + 2 group by 1, 2, 3 order by 1 limit 1`);
    await login(page, "ops@rota.test", "/admin");
    await page.goto("/admin/reschedule");
    await page.locator("input[name=reason]").fill("E2E bank holiday");
    await page.locator("input[name=date]").fill(r.service_date);
    await page.locator("input[name=shift]").fill("1");
    await page.getByLabel(r.name).check();
    await page.getByRole("button", { name: "Find jobs and check conflicts" }).click();
    await page.waitForURL(/\/admin\/reschedule\/[0-9a-f-]{36}/);
    await page.getByLabel("I've checked the conflicts and messages").check();
    await page.getByRole("button", { name: "Confirm and send messages" }).click();
    const movedCount = async () => (await sql(`select 1 from jobs where route_id in (select id from routes where route_template_id = $1) and service_date = $2::date + 1 and status = 'scheduled'`, [r.template, r.service_date])).length;
    await expect.poll(movedCount).toBeGreaterThanOrEqual(Number(r.n));
    expect((await sql(`select 1 from background_tasks where payload->>'template' = 'job_rescheduled'`)).length).toBeGreaterThan(0);

    await page.getByRole("button", { name: "Undo reschedule" }).click();
    const backCount = async () => (await sql(`select 1 from jobs where route_id in (select id from routes where route_template_id = $1) and service_date = $2::date and status = 'scheduled'`, [r.template, r.service_date])).length;
    await expect.poll(backCount).toBe(Number(r.n));
  });

  test("finance shows reconciled payments and exports CSV", async ({ page }) => {
    await sql(`select record_payment('gocardless', 'PM_E2E_FIN_' || substr(md5(random()::text), 1, 6), 'confirmed', 2000, s.customer_id, s.id, null, uk_today(), null, 'Monthly plan')
               from subscriptions s where s.status = 'active' limit 1`);
    await login(page, "ops@rota.test", "/admin/payments");
    await page.goto("/admin/payments");
    await expect(page.getByText("GoCardless payments → ledger")).toBeVisible();
    await expect(page.getByText(/Matched \(\d+\)/).first()).toBeVisible();
    await expect(page.getByText(/Balanced \(\d+ postings\)/)).toBeVisible();
    const csv = await page.request.get("/admin/payments/export");
    expect(csv.status()).toBe(200);
    expect(csv.headers()["content-type"]).toContain("text/csv");
    expect(await csv.text()).toContain("customer_payment");
  });
});
