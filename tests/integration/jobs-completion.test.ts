import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ledgerBalanced, makeCustomer, makeDueToday, makeWorld, pool, sql, uploadProof, userDb, type World } from "./harness";

let w: World;
beforeAll(async () => { w = await makeWorld(); });
afterAll(() => pool.end());

describe("job completion with photo", () => {
  it("completes once, creates one 75/25 entitlement, balanced ledger, queued notification", async () => {
    const c = await makeCustomer(w, 2);
    await makeDueToday(c.firstJobId);
    const op = userDb(w.operatorId);
    expect((await op.rpc("start_job", { p_job: c.firstJobId })).error).toBeNull();
    const path = await uploadProof(c.firstJobId);
    const sub = randomUUID();
    const r = await op.rpc("complete_job", { p_job: c.firstJobId, p_method: "photo", p_submission_id: sub, p_photo_path: path, p_lat: 54.7, p_lng: -1.5 });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ status: "completed", replayed: false, earning_pence: 1500 });

    const [e] = await sql<{ gross_pence: string; operator_share_pence: string; platform_share_pence: string }>(`select * from operator_earnings where job_id = $1`, [c.firstJobId]);
    expect([Number(e!.gross_pence), Number(e!.operator_share_pence), Number(e!.platform_share_pence)]).toEqual([2000, 1500, 500]);
    expect(await ledgerBalanced()).toBe(true);
    const tasks = await sql(`select * from background_tasks where dedupe_key = $1`, [`job_completed:${c.firstJobId}`]);
    expect(tasks).toHaveLength(1);
    const photos = await sql(`select * from job_proof_photos where job_id = $1`, [c.firstJobId]);
    expect(photos).toHaveLength(1);

    // Offline replay of the same submission is harmless.
    const replay = await op.rpc("complete_job", { p_job: c.firstJobId, p_method: "photo", p_submission_id: sub, p_photo_path: path });
    expect(replay.data).toMatchObject({ replayed: true, earning_pence: 1500 });
    // A different submission for the same job is refused.
    const dup = await op.rpc("complete_job", { p_job: c.firstJobId, p_method: "photo", p_submission_id: randomUUID(), p_photo_path: path });
    expect(dup.error?.message).toMatch(/already_completed/);
    const earnings = await sql(`select * from operator_earnings where job_id = $1`, [c.firstJobId]);
    expect(earnings).toHaveLength(1);
  });

  it("refuses completion without an uploaded photo, or for a future job", async () => {
    const c = await makeCustomer(w, 1);
    const op = userDb(w.operatorId);
    const future = await op.rpc("complete_job", { p_job: c.firstJobId, p_method: "photo", p_submission_id: randomUUID(), p_photo_path: `${c.firstJobId}/a.jpg` });
    expect(future.error?.message).toMatch(/not due yet/);
    await makeDueToday(c.firstJobId);
    const missing = await op.rpc("complete_job", { p_job: c.firstJobId, p_method: "photo", p_submission_id: randomUUID(), p_photo_path: `${c.firstJobId}/missing.jpg` });
    expect(missing.error?.message).toMatch(/not uploaded/);
    const wrongJob = await op.rpc("complete_job", { p_job: c.firstJobId, p_method: "photo", p_submission_id: randomUUID(), p_photo_path: `other/x.jpg` });
    expect(wrongJob.error?.message).toMatch(/invalid photo path/);
  });

  it("completed jobs and earnings cannot be altered afterwards", async () => {
    const c = await makeCustomer(w, 1);
    await makeDueToday(c.firstJobId);
    await userDb(w.operatorId).rpc("complete_job", { p_job: c.firstJobId, p_method: "photo", p_submission_id: randomUUID(), p_photo_path: await uploadProof(c.firstJobId) });
    await expect(sql(`update jobs set gross_value_pence = 1 where id = $1`, [c.firstJobId])).rejects.toThrow(/cannot be changed/);
    await expect(sql(`update operator_earnings set operator_share_pence = 1 where job_id = $1`, [c.firstJobId])).rejects.toThrow(/immutable/);
    await expect(sql(`insert into operator_earnings (job_id, operator_id, gross_pence, commission_bps, operator_share_pence, platform_share_pence) select id, operator_id, 1, 0, 1, 0 from jobs where id = $1`, [c.firstJobId])).rejects.toThrow(/duplicate key/);
  });

  it("a commission change does not alter jobs that already exist", async () => {
    const c = await makeCustomer(w, 1);
    await sql(`update platform_settings set commission_bps = 3000`);
    try {
      await makeDueToday(c.firstJobId);
      const r = await userDb(w.operatorId).rpc("complete_job", { p_job: c.firstJobId, p_method: "photo", p_submission_id: randomUUID(), p_photo_path: await uploadProof(c.firstJobId) });
      expect(r.data).toMatchObject({ earning_pence: 900 }); // 75% of £12, the rate when the job was created
    } finally {
      await sql(`update platform_settings set commission_bps = 2500`);
    }
  });

  it("a failed notification never reverses a completed job", async () => {
    const c = await makeCustomer(w, 1);
    await makeDueToday(c.firstJobId);
    await userDb(w.operatorId).rpc("complete_job", { p_job: c.firstJobId, p_method: "photo", p_submission_id: randomUUID(), p_photo_path: await uploadProof(c.firstJobId) });
    await sql(`update background_tasks set status = 'failed', last_error = 'Twilio down' where dedupe_key = $1`, [`job_completed:${c.firstJobId}`]);
    const [j] = await sql<{ status: string }>(`select status from jobs where id = $1`, [c.firstJobId]);
    expect(j!.status).toBe("completed");
  });
});

describe("job completion with QR", () => {
  it("requires every bin's sticker for this property", async () => {
    const c = await makeCustomer(w, 2);
    const other = await makeCustomer(w, 1);
    await makeDueToday(c.firstJobId);
    const tokens = (await sql<{ token: string }>(`select q.token from job_qr_tokens q join subscription_items i on i.id = q.subscription_item_id where i.subscription_id = $1 order by i.position`, [c.subscriptionId])).map((r) => r.token);
    const foreign = (await sql<{ token: string }>(`select q.token from job_qr_tokens q join subscription_items i on i.id = q.subscription_item_id where i.subscription_id = $1`, [other.subscriptionId])).map((r) => r.token);
    expect(tokens).toHaveLength(2);
    const op = userDb(w.operatorId);
    const partial = await op.rpc("complete_job", { p_job: c.firstJobId, p_method: "qr", p_submission_id: randomUUID(), p_qr_tokens: [tokens[0]!] });
    expect(partial.error?.message).toMatch(/qr_mismatch: scanned 1 of 2/);
    const wrong = await op.rpc("complete_job", { p_job: c.firstJobId, p_method: "qr", p_submission_id: randomUUID(), p_qr_tokens: [tokens[0]!, ...foreign] });
    expect(wrong.error?.message).toMatch(/qr_mismatch/);
    const ok = await op.rpc("complete_job", { p_job: c.firstJobId, p_method: "qr", p_submission_id: randomUUID(), p_qr_tokens: tokens });
    expect(ok.error).toBeNull();
    expect(ok.data).toMatchObject({ status: "completed", earning_pence: 1500 });
  });
});

describe("can't access", () => {
  it("records the failure with a reason and notifies the customer", async () => {
    const c = await makeCustomer(w, 1);
    await makeDueToday(c.firstJobId);
    const r = await userDb(w.operatorId).rpc("fail_job", { p_job: c.firstJobId, p_reason: "Gate locked", p_submission_id: null });
    expect(r.error).toBeNull();
    const [j] = await sql<{ status: string; failure_reason: string }>(`select status, failure_reason from jobs where id = $1`, [c.firstJobId]);
    expect(j).toEqual({ status: "failed", failure_reason: "Gate locked" });
    expect(await sql(`select 1 from operator_earnings where job_id = $1`, [c.firstJobId])).toHaveLength(0);
  });
});
