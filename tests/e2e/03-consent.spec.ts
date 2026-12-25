import { expect, test } from "@playwright/test";
import { one, sql } from "./helpers";

test("marketing unsubscribe works from the link and by one-click, and leaves service messages on", async ({ page, request }) => {
  const p = await one<{ id: string }>(`select id from profiles where email = 'arjun@rota.test'`);
  await sql(`select set_marketing_consent($1, true, true, 'e2e', 'Offers')`, [p.id]);
  const { unsubscribe_token: token } = await one<{ unsubscribe_token: string }>(`select unsubscribe_token from notification_preferences where profile_id = $1`, [p.id]);

  await page.goto(`/unsubscribe?token=${token}`);
  await page.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(page.getByText("You're unsubscribed.")).toBeVisible();
  let prefs = await one<{ marketing_email: boolean; marketing_sms: boolean; transactional_email: boolean }>(`select * from notification_preferences where profile_id = $1`, [p.id]);
  expect(prefs).toMatchObject({ marketing_email: false, marketing_sms: false, transactional_email: true });

  // RFC 8058 one-click (what mail clients send from List-Unsubscribe-Post).
  await sql(`select set_marketing_consent($1, true, false, 'e2e', 'Offers')`, [p.id]);
  const res = await request.post(`/api/unsubscribe?token=${token}`, { form: { "List-Unsubscribe": "One-Click" } });
  expect(res.ok()).toBe(true);
  prefs = await one(`select * from notification_preferences where profile_id = $1`, [p.id]);
  expect(prefs.marketing_email).toBe(false);

  // A made-up token does nothing.
  await page.goto(`/unsubscribe?token=${"x".repeat(32)}`);
  await page.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(page.getByText(/isn.t valid|invalid|expired/i)).toBeVisible();
});
