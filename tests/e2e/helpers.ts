import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { expect, type Page } from "@playwright/test";

export const pool = new pg.Pool({ connectionString: process.env.E2E_DATABASE_URL ?? "postgres://postgres@localhost:54322/rota_dev", max: 2 });
export async function sql<T = Record<string, unknown>>(q: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query(q, params)).rows as T[];
}
export async function one<T = Record<string, unknown>>(q: string, params: unknown[] = []): Promise<T> {
  const rows = await sql<T>(q, params);
  if (!rows[0]) throw new Error(`no row: ${q}`);
  return rows[0];
}

const mailDir = path.resolve("tmp/mail");

/** The newest auth link emailed to an address since a moment in time. */
export async function mailLink(page: Page, email: string, since: number): Promise<string> {
  for (let i = 0; i < 60; i++) {
    for (const f of fs.readdirSync(mailDir).filter((n) => Number(n.split("-")[0]) >= since).sort().reverse()) {
      const m = JSON.parse(fs.readFileSync(path.join(mailDir, f), "utf8")) as { to: string[]; text: string };
      const link = m.to.includes(email) ? /(http:\/\/localhost:54321\/auth\/v1\/verify[^\s\]"]+)/.exec(m.text)?.[1] : undefined;
      if (link) return link.replace(/&amp;/g, "&");
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no email for ${email}`);
}

/** Registers a new account and confirms the email address. */
export async function register(page: Page, name: string, email: string, password: string) {
  const since = Date.now();
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.locator("#password").fill(password);
  await page.locator("#terms").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
  await page.goto(await mailLink(page, email, since));
}

/** Seeded accounts share a local-only password. */
export async function passwordLogin(page: Page, email: string, next: string, password = "rota-local-demo") {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  if (!(await page.locator("#password").count())) await page.getByRole("button", { name: /password/i }).first().click();
  await page.locator("form:has(#password) input[type=email]").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("form:has(#password) button[type=submit]").first().click();
  await page.waitForURL(`**${next}**`);
}

/** Real passwordless sign-in: requests a magic link and follows it from the local mail sink. */
export async function login(page: Page, email: string, next = "") {
  const since = Date.now();
  await page.goto(`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  await page.locator("#email").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
  await page.goto(await mailLink(page, email, since));
  await page.waitForLoadState("networkidle");
}

/** Puts an operator's next unfinished route on today's date (test data only). */
export async function routeToday(operatorId: string): Promise<{ routeId: string; jobIds: string[] }> {
  const r = await one<{ id: string }>(
    `select r.id from routes r where r.operator_id = $1 and exists (select 1 from jobs j where j.route_id = r.id and j.status = 'scheduled')
     order by r.service_date limit 1`, [operatorId]);
  await sql(`update routes set service_date = uk_today() where id = $1`, [r.id]);
  await sql(`update jobs set service_date = uk_today() where route_id = $1`, [r.id]);
  const jobs = await sql<{ id: string }>(`select j.id from jobs j join route_stops s on s.job_id = j.id where j.route_id = $1 and j.status = 'scheduled' order by s.position`, [r.id]);
  return { routeId: r.id, jobIds: jobs.map((j) => j.id) };
}

export const PHOTO = path.resolve("tests/e2e/fixtures/bins.jpg");
export const DAN = "00000000-0000-4000-a000-000000000011";
