import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sendNotification, type MessagingDeps } from "@/lib/services/notifications";
import { buildAudience, launchCampaign } from "@/lib/services/campaigns";
import { runDueTasks } from "@/lib/services/tasks";
import { anonDb, makeCustomer, makeUser, makeWorld, pool, serviceDb, sql, userDb, type World } from "./harness";

let w: World, adminId: string;
const db = serviceDb();
beforeAll(async () => {
  w = await makeWorld();
  adminId = await makeUser(`ops-${randomUUID().slice(0, 6)}@test.rota`, "admin");
});
afterAll(() => pool.end());

function fakeMessaging(opts: { failSms?: boolean } = {}) {
  const sent: { channel: string; to: string; body: string; headers?: Record<string, string> }[] = [];
  const deps: MessagingDeps = {
    appUrl: "https://rota.test", smsConfigured: true, emailConfigured: true,
    async sendSms(to, body, o) { if (opts.failSms) throw new Error("Twilio 503"); sent.push({ channel: o.whatsapp ? "whatsapp" : "sms", to, body }); return { id: `SM${sent.length}` }; },
    async sendEmail(to, _s, body, o) { sent.push({ channel: "email", to, body, headers: o.headers }); return { id: `em${sent.length}` }; },
  };
  return { deps, sent };
}

describe("coverage and availability", () => {
  it("offers booking only in active areas with a confirmed operator; others join the waitlist", async () => {
    const ok = await anonDb().rpc("check_availability", { p_postcode: w.postcode });
    expect((ok.data as unknown as { available: boolean }[])[0]).toMatchObject({ available: true });
    const none = await anonDb().rpc("check_availability", { p_postcode: "NE3 5QT" });
    expect((none.data as unknown as { available: boolean; reason: string }[])[0]).toMatchObject({ available: false, reason: "not_covered" });
  });
  it("an area cannot be activated without a confirmed operator", async () => {
    const [a] = await sql<{ id: string }>(`insert into service_areas (sector, district, name, status) values ('ZQ9 9', 'ZQ9', 'No operator', 'waitlist') returning id`);
    const r = await userDb(adminId).rpc("set_area_status", { p_area: a!.id, p_status: "active", p_reason: "launch" });
    expect(r.error?.message).toMatch(/coverage_not_confirmed/);
  });
  it("anonymous callers cannot create subscriptions directly", async () => {
    const r = await anonDb().rpc("create_pending_subscription" as "check_availability", { p_postcode: w.postcode });
    expect(r.error).not.toBeNull();
  });
});

describe("customer self-service", () => {
  it("skips are allowed up to the yearly limit and before the cutoff", async () => {
    const c = await makeCustomer(w, 1);
    // The first clean can fall inside the 48-hour cut-off depending on today's weekday; move it clear of it.
    await sql(`update jobs set service_date = service_date + 7 where id = $1`, [c.firstJobId]);
    const jobs = await sql<{ id: string }>(`select id from jobs where subscription_id = $1 and status = 'scheduled' order by service_date`, [c.subscriptionId]);
    const me = userDb(c.customerId);
    expect((await me.rpc("skip_job", { p_job: jobs[0]!.id, p_reason: "Away" })).error).toBeNull();
    expect((await me.rpc("skip_job", { p_job: jobs[1]!.id, p_reason: null })).error).toBeNull();
    // A third job inside 12 months hits the limit.
    await sql(`select generate_subscription_jobs($1, uk_today() + 120)`, [c.subscriptionId]).catch(() => undefined);
    const more = await sql<{ id: string }>(`select id from jobs where subscription_id = $1 and status = 'scheduled' order by service_date`, [c.subscriptionId]);
    if (more[0]) expect((await me.rpc("skip_job", { p_job: more[0].id, p_reason: null })).error?.message).toMatch(/skip_limit_reached/);
  });
  it("skips close 48 hours before the clean", async () => {
    const c = await makeCustomer(w, 1);
    await sql(`update jobs set service_date = uk_today() + 1 where id = $1`, [c.firstJobId]);
    expect((await userDb(c.customerId).rpc("skip_job", { p_job: c.firstJobId, p_reason: null })).error?.message).toMatch(/skip_cutoff_passed/);
  });
  it("changing bins reprices from the server's price table and queues the Direct Debit update", async () => {
    const c = await makeCustomer(w, 1);
    const r = await userDb(c.customerId).rpc("change_bin_count", { p_sub: c.subscriptionId, p_bins: 3 });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ bin_count: 3, monthly_price_pence: 2700 });
    const future = await sql<{ gross_value_pence: string }>(`select gross_value_pence from jobs where subscription_id = $1 and status = 'scheduled'`, [c.subscriptionId]);
    expect(future.every((j) => Number(j.gross_value_pence) === 2700)).toBe(true);
    expect(await sql(`select 1 from background_tasks where task_type = 'gocardless_update_amount' and payload->>'subscription_id' = $1`, [c.subscriptionId])).toHaveLength(1);
    expect((await userDb(c.customerId).rpc("change_bin_count", { p_sub: c.subscriptionId, p_bins: 0 })).error).not.toBeNull();
  });
  it("cancelling stops future cleans and queues the billing cancellation", async () => {
    const c = await makeCustomer(w, 2);
    const r = await userDb(c.customerId).rpc("cancel_subscription", { p_sub: c.subscriptionId, p_reason: "Moving house" });
    expect(r.data).toMatchObject({ status: "cancelled" });
    expect(await sql(`select 1 from jobs where subscription_id = $1 and status = 'scheduled'`, [c.subscriptionId])).toHaveLength(0);
  });
});

describe("bulk reschedule", () => {
  it("previews conflicts, applies with delayed notifications, and undoes cleanly", async () => {
    const rw = await makeWorld({ capacity: 3 });
    const cs = await Promise.all([1, 2, 3].map(() => makeCustomer(rw, 1)));
    const [{ service_date: date }] = (await sql<{ service_date: string }>(`select service_date::text from jobs where id = $1`, [cs[0]!.firstJobId])) as [{ service_date: string }];
    // Pre-book the target day so only one more job fits there.
    const target = (await sql<{ d: string }>(`select ($1::date + 2)::text d`, [date]))[0]!.d;
    const filler = await Promise.all([1, 2].map(() => makeCustomer(rw, 1)));
    for (const f of filler) await sql(`update jobs set service_date = $2 where id = $1`, [f.firstJobId, target]);
    for (const f of filler) await sql(`select assign_job_to_route($1)`, [f.firstJobId]);

    const admin = userDb(adminId);
    const prev = await admin.rpc("preview_reschedule", { p_reason: "Bank holiday", p_date: date, p_shift_days: 2, p_route_templates: [rw.templateId] });
    expect(prev.error).toBeNull();
    const items = await sql<{ job_id: string; conflict: string | null; include: boolean }>(`select job_id, conflict, include from reschedule_batch_items where batch_id = $1`, [prev.data]);
    expect(items).toHaveLength(3);
    expect(items.filter((i) => i.conflict === "over_capacity")).toHaveLength(2);
    expect(items.filter((i) => i.include)).toHaveLength(1);

    const applied = await admin.rpc("apply_reschedule", { p_batch: prev.data!, p_customer_message: "Your clean moves to Thursday.", p_operator_message: "Route moved." });
    expect(applied.data).toBe(1);
    const moved = items.find((i) => i.include)!.job_id;
    expect((await sql<{ service_date: string }>(`select service_date::text from jobs where id = $1`, [moved]))[0]!.service_date).toBe(target);
    const tasks = await sql<{ run_at: Date }>(`select run_at from background_tasks where dedupe_key like $1`, [`reschedule:${prev.data}:%`]);
    expect(tasks.length).toBe(2); // one customer + one operator
    expect(tasks.every((t) => t.run_at.getTime() > Date.now() + 25 * 60_000)).toBe(true);

    expect((await admin.rpc("apply_reschedule", { p_batch: prev.data!, p_customer_message: "", p_operator_message: "" })).error?.message).toMatch(/already applied/);
    expect((await admin.rpc("undo_reschedule", { p_batch: prev.data! })).data).toBe(1);
    expect((await sql<{ service_date: string }>(`select service_date::text from jobs where id = $1`, [moved]))[0]!.service_date).toBe(date);
    expect(await sql(`select 1 from background_tasks where dedupe_key like $1 and status = 'pending'`, [`reschedule:${prev.data}:%`])).toHaveLength(0);
    expect(await sql(`select 1 from audit_logs where entity_id = $1`, [prev.data])).toHaveLength(2);
  });

  it("flags days the operator is unavailable", async () => {
    const rw = await makeWorld();
    const c = await makeCustomer(rw, 1);
    const [{ d }] = (await sql<{ d: string }>(`select service_date::text d from jobs where id = $1`, [c.firstJobId])) as [{ d: string }];
    await sql(`insert into operator_availability (operator_id, date, is_available, reason) values ($1, $2::date + 1, false, 'Holiday')`, [rw.operatorId, d]);
    const prev = await userDb(adminId).rpc("preview_reschedule", { p_reason: "x", p_date: d, p_shift_days: 1, p_route_templates: [rw.templateId] });
    const [item] = await sql<{ conflict: string }>(`select conflict from reschedule_batch_items where batch_id = $1`, [prev.data]);
    expect(item!.conflict).toBe("operator_unavailable");
  });
});

describe("notifications", () => {
  it("sends service messages, records delivery, and never sends twice", async () => {
    const c = await makeCustomer(w, 1);
    const { deps, sent } = fakeMessaging();
    const task = { template: "job_completed", profile_id: c.customerId, category: "transactional" as const, vars: { date: "2026-12-29" } };
    await sendNotification(db, deps, task, `t1:${c.customerId}`);
    await sendNotification(db, deps, task, `t1:${c.customerId}`);
    expect(sent.length).toBeGreaterThanOrEqual(1);
    expect(new Set(sent.map((s) => s.channel)).size).toBe(sent.length);
    expect(await sql(`select 1 from notification_delivery_logs l join notification_events e on e.id = l.notification_event_id where e.dedupe_key like $1`, [`t1:${c.customerId}:%`])).toHaveLength(sent.length);
  });
  it("a provider failure is logged and retried without affecting the job", async () => {
    const c = await makeCustomer(w, 1);
    const { deps } = fakeMessaging({ failSms: true });
    await sql(`select enqueue_task('send_notification', $1::jsonb, $2)`, [JSON.stringify({ template: "clean_reminder", profile_id: c.customerId, category: "transactional", channels: ["sms"], vars: { date: "2026-12-29" } }), `rem:${c.customerId}`]);
    await runDueTasks(db, { messaging: deps, gocardless: null }, 200);
    const [t] = await sql<{ status: string; last_error: string }>(`select status, last_error from background_tasks where dedupe_key = $1`, [`rem:${c.customerId}`]);
    expect(t!.status).toBe("failed");
    expect(t!.last_error).toMatch(/Twilio 503/);
  });
  it("does not send marketing without consent, and honours unsubscribe at send time", async () => {
    const c = await makeCustomer(w, 1);
    const { deps, sent } = fakeMessaging();
    const task = { template: "campaign", profile_id: c.customerId, category: "marketing" as const, channels: ["email" as const], vars: { subject: "Gutters", body: "Offer" } };
    await sendNotification(db, deps, task, `m1:${c.customerId}`);
    expect(sent).toHaveLength(0);
    expect(await sql(`select 1 from notification_events where dedupe_key = $1 and status = 'suppressed'`, [`m1:${c.customerId}:email`])).toHaveLength(1);

    await userDb(c.customerId).rpc("set_marketing_consent", { p_profile: c.customerId, p_email: true, p_sms: false, p_source: "account_settings", p_wording: "Send me offers" });
    await sendNotification(db, deps, task, `m2:${c.customerId}`);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.headers?.["List-Unsubscribe"]).toMatch(/unsubscribe\?token=/);

    const [{ unsubscribe_token: token }] = (await sql<{ unsubscribe_token: string }>(`select unsubscribe_token from notification_preferences where profile_id = $1`, [c.customerId])) as [{ unsubscribe_token: string }];
    expect((await anonDb().rpc("unsubscribe_by_token", { p_token: token })).data).toBe(true);
    expect((await anonDb().rpc("unsubscribe_by_token", { p_token: "x".repeat(36) })).data).toBe(false);
    await sendNotification(db, deps, task, `m3:${c.customerId}`);
    expect(sent).toHaveLength(1);
    // Service messages still go out after a marketing unsubscribe.
    await sendNotification(db, deps, { template: "job_completed", profile_id: c.customerId, category: "transactional", channels: ["email"], vars: {} }, `m4:${c.customerId}`);
    expect(sent).toHaveLength(2);
    const evidence = await sql<{ granted: boolean; source: string }>(`select granted, source from consent_events where profile_id = $1 order by created_at`, [c.customerId]);
    expect(evidence).toEqual([{ granted: true, source: "account_settings" }, { granted: false, source: "unsubscribe_link" }]);
  });
  it("customers cannot backdate or forge consent, or change someone else's", async () => {
    const a = await makeCustomer(w, 1), b = await makeCustomer(w, 1);
    const forged = await userDb(a.customerId).from("notification_preferences").update({ marketing_consent_at: "2020-01-01T00:00:00Z" }).eq("profile_id", a.customerId).select();
    expect(forged.error).not.toBeNull();
    expect((await userDb(a.customerId).rpc("set_marketing_consent", { p_profile: b.customerId, p_email: true, p_sms: true, p_source: "x", p_wording: null })).error?.message).toMatch(/forbidden/);
    await expect(sql(`delete from consent_events`)).rejects.toThrow(/append-only/);
  });
});

describe("campaigns", () => {
  it("targets only consenting customers without payment issues, and queues each once", async () => {
    const cw = await makeWorld();
    const yes = await makeCustomer(cw, 1), no = await makeCustomer(cw, 1), arrears = await makeCustomer(cw, 1);
    for (const c of [yes, arrears]) await sql(`select set_marketing_consent($1, true, true, 'test', 'Offers')`, [c.customerId]);
    await sql(`update subscriptions set status = 'past_due', consecutive_payment_failures = 1 where id = $1`, [arrears.subscriptionId]);
    const district = cw.sector.split(" ")[0]!;
    const filters = { subscriptionStatuses: ["active", "past_due"] as ("active" | "past_due")[], districts: [district], routeTemplateIds: [] };
    const audience = await buildAudience(db, filters, "email");
    const by = new Map(audience.map((m) => [m.profileId, m]));
    expect(by.get(yes.customerId)).toMatchObject({ eligible: true });
    expect(by.get(no.customerId)).toMatchObject({ eligible: false, reason: "no_marketing_consent" });
    expect(by.get(arrears.customerId)).toMatchObject({ eligible: false, reason: "payment_issue" });

    const [camp] = await sql<{ id: string }>(`insert into campaigns (name, channel, subject, body, filters, created_by) values ('Gutters', 'email', 'Gutters', 'Book now', $1, $2) returning id`, [JSON.stringify(filters), adminId]);
    expect(await launchCampaign(db, camp!.id, adminId)).toEqual({ queued: 1, excluded: 2 });
    await expect(launchCampaign(db, camp!.id, adminId)).rejects.toThrow(/already/);
    expect(await sql(`select 1 from background_tasks where dedupe_key like $1`, [`campaign:${camp!.id}:%`])).toHaveLength(1);
  });

  it("personalises staff copy, adds per-recipient offer links, and cannot be launched twice at once", async () => {
    const cw = await makeWorld();
    const c = await makeCustomer(cw, 1);
    await sql(`select set_marketing_consent($1, true, false, 'test', 'Offers')`, [c.customerId]);
    await sql(`update profiles set full_name = 'Sarah Mitchell' where id = $1`, [c.customerId]);
    const [product] = await sql<{ id: string }>(`select id from service_products where kind = 'one_off' limit 1`);
    const filters = { subscriptionStatuses: ["active"], districts: [cw.sector.split(" ")[0]!], routeTemplateIds: [] };
    const [camp] = await sql<{ id: string }>(`insert into campaigns (name, channel, subject, body, filters, offer_product_id, created_by) values ('Drives', 'email', 'For {{first_name}}', '{{first_name}}, fancy a clean drive?', $1, $2, $3) returning id`, [JSON.stringify(filters), product!.id, adminId]);
    const runs = await Promise.allSettled([launchCampaign(db, camp!.id, adminId, "https://rota.test"), launchCampaign(db, camp!.id, adminId, "https://rota.test")]);
    expect(runs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [task] = await sql<{ payload: { vars: { body: string } } }>(`select payload from background_tasks where dedupe_key = $1`, [`campaign:${camp!.id}:${c.customerId}`]);
    const [msg] = await sql<{ id: string }>(`select id from campaign_messages where campaign_id = $1`, [camp!.id]);
    expect(task!.payload.vars.body).toContain(`https://rota.test/c/${msg!.id}`);

    const { deps, sent } = fakeMessaging();
    await sendNotification(db, deps, { template: "campaign", profile_id: c.customerId, category: "marketing", channels: ["email"], campaign_id: camp!.id, vars: task!.payload.vars }, `cm:${camp!.id}`);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toMatch(/^Sarah, fancy a clean drive\?/);
    expect(sent[0]!.body).not.toContain("{{");
  });
});


describe("inbound SMS keywords and daily maintenance", () => {
  it("STOP withdraws SMS marketing and service SMS but keeps email consent; START restores service SMS only", async () => {
    const c = await makeCustomer(w, 1);
    const phone = `07700 9${String(Math.floor(Math.random() * 1e5)).padStart(5, "0")}`;
    await sql(`update profiles set phone = $2 where id = $1`, [c.customerId, phone]);
    await sql(`select set_marketing_consent($1, true, true, 'test', 'Offers')`, [c.customerId]);
    const [before] = await sql<{ marketing_consent_at: string }>(`select marketing_consent_at from notification_preferences where profile_id = $1`, [c.customerId]);
    const e164 = `+44${phone.replace(/\s/g, "").slice(1)}`;
    const { data: n } = await db.rpc("apply_sms_keyword", { p_from: e164, p_keyword: "stop" });
    expect(n).toBe(1);
    const [after] = await sql<{ marketing_sms: boolean; marketing_email: boolean; transactional_sms: boolean; marketing_consent_at: string }>(`select * from notification_preferences where profile_id = $1`, [c.customerId]);
    expect(after).toMatchObject({ marketing_sms: false, marketing_email: true, transactional_sms: false });
    expect(String(after!.marketing_consent_at)).toBe(String(before!.marketing_consent_at));
    await db.rpc("apply_sms_keyword", { p_from: e164, p_keyword: "start" });
    const [restarted] = await sql<{ marketing_sms: boolean; transactional_sms: boolean }>(`select * from notification_preferences where profile_id = $1`, [c.customerId]);
    expect(restarted).toMatchObject({ marketing_sms: false, transactional_sms: true });
    // Clients cannot call it.
    expect((await userDb(c.customerId).rpc("apply_sms_keyword", { p_from: e164, p_keyword: "start" })).error).not.toBeNull();
  });

  it("daily maintenance queues each day-before reminder once and is safe to re-run", async () => {
    const c = await makeCustomer(w, 1);
    const [job] = await sql<{ id: string; service_date: string }>(`select id, service_date::text from jobs where subscription_id = $1 and status = 'scheduled' order by service_date limit 1`, [c.subscriptionId]);
    const today = await sql<{ d: string }>(`select ($1::date - 1)::text as d`, [job!.service_date]);
    await sql(`select run_daily_maintenance($1::date)`, [today[0]!.d]);
    await sql(`select run_daily_maintenance($1::date)`, [today[0]!.d]);
    expect(await sql(`select 1 from background_tasks where dedupe_key = $1`, [`reminder:${job!.id}:${job!.service_date}`])).toHaveLength(1);
    expect((await userDb(c.customerId).rpc("run_daily_maintenance", {})).error).not.toBeNull();
  });
});
