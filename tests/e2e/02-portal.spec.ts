import { expect, test } from "@playwright/test";
import { login, one, sql } from "./helpers";

const SARAH = "sarah@rota.test";

test.describe("customer portal", () => {
  test("a customer skips their next clean and it is recorded once", async ({ page }) => {
    await login(page, SARAH, "/account/subscription");
    await page.goto("/account/subscription");
    const before = await one<{ n: string }>(`select count(*)::text as n from jobs j join profiles p on p.id = j.customer_id where p.email = $1 and j.status = 'skipped'`, [SARAH]);
    // Close to a service day the first clean is past its 48-hour cut-off, so take the first one still open.
    await page.getByRole("button", { name: "Skip this clean", disabled: false }).first().click();
    await page.getByRole("button", { name: "Yes, skip this clean" }).click();
    await expect(page.getByRole("button", { name: "Done" })).toBeVisible();
    const after = await one<{ n: string }>(`select count(*)::text as n from jobs j join profiles p on p.id = j.customer_id where p.email = $1 and j.status = 'skipped'`, [SARAH]);
    expect(Number(after.n)).toBe(Number(before.n) + 1);
  });

  test("a customer approves a one-off with explicit wording, charged on their Direct Debit", async ({ page }) => {
    await login(page, SARAH, "/account/services");
    await page.goto("/account/services");
    await page.getByRole("button", { name: "Review and approve" }).first().click();
    await page.getByRole("button", { name: /^Approve £/ }).click();
    await page.waitForURL(/approved/);
    const o = await one<{ status: string; approval_text: string; payment_method: string; job_id: string | null }>(
      `select o.status, o.approval_text, o.payment_method, o.job_id from service_orders o join profiles p on p.id = o.customer_id where p.email = $1 order by o.created_at desc limit 1`, [SARAH]);
    expect(o.status).toBe("scheduled");
    expect(o.payment_method).toBe("gocardless_mandate");
    expect(o.approval_text).toMatch(/^I approve .+ for £\d+\.\d{2}\.$/);
    expect(o.job_id).not.toBeNull();
    // The charge is a queued task, collected only by GoCardless: no payment is recorded as paid yet.
    expect(await sql(`select 1 from payment_transactions where service_order_id = (select id from service_orders where approval_text = $1) and status in ('confirmed','paid_out')`, [o.approval_text])).toHaveLength(0);
  });

  test("another customer's receipt is not reachable", async ({ page }) => {
    await sql(`select record_payment('gocardless', 'PM_E2E_' || substr(md5(random()::text), 1, 8), 'confirmed', 1200, p.id, s.id, null, uk_today(), null, 'Monthly plan')
               from profiles p join subscriptions s on s.customer_id = p.id where p.email = 'arjun@rota.test' limit 1`);
    const other = await one<{ id: string }>(`select pt.id from payment_transactions pt join profiles p on p.id = pt.customer_id where p.email = 'arjun@rota.test' limit 1`);
    await login(page, SARAH, "/account/payments");
    const res = await page.request.get(`/account/payments/${other.id}/receipt`);
    expect(res.status()).toBe(404);
  });
});
