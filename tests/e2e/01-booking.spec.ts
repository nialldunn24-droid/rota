import { expect, test } from "@playwright/test";
import { one, sql } from "./helpers";

test.describe("booking funnel", () => {
  test("a covered postcode reaches Direct Debit set-up, and nothing is activated without a mandate", async ({ page }) => {
    const email = `e2e.book.${Date.now()}@example.com`;
    await page.goto("/book?postcode=DH1%204EL");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL("**/book/address**");
    await page.locator("#line1").fill("21 Claypath");
    await page.getByText("Not sure").click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL("**/book/bins**");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL("**/book/plan**");
    // Price shown comes from the database price table for the sector.
    const prices = (await sql<{ price: string }>(`select monthly_price_pence::text as price from price_table('DH1 4')`)).map((r) => `£${Number(r.price) / 100}`);
    const shown = (await page.locator("p", { hasText: "/month" }).first().textContent())!.replace(/\s*\/month/, "").trim();
    expect(prices).toContain(shown);
    await page.getByText("Looks good").click();
    await page.waitForURL("**/book/checkout**");
    await page.locator("#fullName").fill("E2E Booker");
    await page.locator("#email").fill(email);
    await page.locator("#mobile").fill("07700 900456");
    await page.getByRole("button", { name: "Continue to payment" }).click();
    await page.waitForURL("**step=debit**");
    await page.getByRole("button", { name: "Set up Direct Debit" }).click();
    await page.waitForLoadState("networkidle");

    if (process.env.GOCARDLESS_ACCESS_TOKEN) {
      await expect(page).toHaveURL(/gocardless\.com/);
    } else {
      // Without GoCardless credentials the app says so instead of faking success.
      await expect(page.getByRole("alert").filter({ hasText: "isn't available right now. Nothing has been charged." })).toBeVisible();
    }
    const active = await sql(`select 1 from subscriptions s join profiles p on p.id = s.customer_id where p.email = $1 and s.status = 'active'`, [email]);
    expect(active).toHaveLength(0);
  });

  test("an uncovered postcode joins the waitlist", async ({ page }) => {
    const email = `e2e.wait.${Date.now()}@example.com`;
    await page.goto("/book?postcode=DH6%201AA");
    await expect(page.getByRole("button", { name: "Join the waitlist" })).toBeVisible();
    await page.locator("input[name=email]").fill(email);
    await page.getByRole("button", { name: "Join the waitlist" }).click();
    await page.waitForLoadState("networkidle");
    const row = await one<{ sector: string }>(`select sector from waitlist_entries where email = $1`, [email]);
    expect(row.sector).toBe("DH6 1");
  });
});
