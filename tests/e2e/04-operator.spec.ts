import { expect, test } from "@playwright/test";
import { DAN, PHOTO, login, one, routeToday } from "./helpers";

async function completeWithPhoto(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Start job" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Take a photo/ }).click();
  await (await chooser).setFiles(PHOTO);
  await page.getByRole("button", { name: /Complete job/ }).click();
}

async function waitForStatus(jobId: string, status: string) {
  await expect.poll(async () => (await one<{ status: string }>(`select status from jobs where id = $1`, [jobId])).status, { timeout: 20_000 }).toBe(status);
}

test.describe("operator app", () => {
  test("completes a job with photo proof and earns the operator share", async ({ page }) => {
    const { jobIds } = await routeToday(DAN);
    await login(page, "dan@rota.test", "/operator");
    await page.goto(`/operator/jobs/${jobIds[0]}`);
    await completeWithPhoto(page);
    await waitForStatus(jobIds[0]!, "completed");
    const r = await one<{ method: string; photos: string; earn: string; gross: string; bps: number }>(
      `select j.completion_method as method, (select count(*) from job_proof_photos where job_id = j.id)::text as photos,
              e.operator_share_pence::text as earn, j.gross_value_pence::text as gross, j.commission_bps as bps
         from jobs j join operator_earnings e on e.job_id = j.id where j.id = $1`, [jobIds[0]]);
    expect(r.method).toBe("photo");
    expect(Number(r.photos)).toBe(1);
    expect(Number(r.earn)).toBe(Number(r.gross) - Math.round((Number(r.gross) * r.bps) / 10000));
  });

  test("completes a job offline and syncs it when the signal returns", async ({ page, context }) => {
    const { jobIds } = await routeToday(DAN);
    const job = jobIds.find(Boolean)!;
    await login(page, "dan@rota.test", "/operator");
    await page.goto("/operator/routes", { waitUntil: "networkidle" });
    await page.goto(`/operator/jobs/${job}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(1500); // service worker installs and caches this job
    await context.setOffline(true);
    await completeWithPhoto(page);
    await expect(page.getByText(/Saved on this phone/)).toBeVisible();
    expect((await one<{ status: string }>(`select status from jobs where id = $1`, [job])).status).not.toBe("completed");
    await context.setOffline(false);
    await waitForStatus(job, "completed");
  });

  test("an operator cannot open another operator's job", async ({ page }) => {
    const other = await one<{ id: string }>(`select id from jobs where operator_id <> $1 and status = 'scheduled' limit 1`, [DAN]);
    await login(page, "dan@rota.test", "/operator");
    const res = await page.goto(`/operator/jobs/${other.id}`);
    expect(res?.status()).toBe(404);
  });
});
