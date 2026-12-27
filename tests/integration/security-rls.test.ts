import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonDb, asUser, makeCustomer, makeDueToday, makeUser, makeWorld, pool, sql, userDb, type Customer, type World } from "./harness";

let w: World, a: Customer, b: Customer, adminId: string;

beforeAll(async () => {
  w = await makeWorld();
  a = await makeCustomer(w, 2);
  b = await makeCustomer(w, 1);
  adminId = await makeUser(`admin-${Date.now()}@test.rota`, "admin");
  await makeDueToday(a.firstJobId);
});
afterAll(() => pool.end());

describe("customer data isolation", () => {
  it("a customer sees only their own subscription, property, jobs and payments", async () => {
    const db = userDb(a.customerId);
    const subs = await db.from("subscriptions").select("id");
    expect(subs.data!.map((s) => s.id)).toEqual([a.subscriptionId]);
    const props = await db.from("properties").select("id");
    expect(props.data!.map((p) => p.id)).toEqual([a.propertyId]);
    const jobs = await db.from("jobs").select("customer_id");
    expect(jobs.data!.length).toBeGreaterThan(0);
    expect(new Set(jobs.data!.map((j) => j.customer_id))).toEqual(new Set([a.customerId]));
    const other = await db.from("subscriptions").select("id").eq("id", b.subscriptionId);
    expect(other.data).toEqual([]);
  });
  it("a customer cannot read other people's profiles, ledger or payments", async () => {
    const db = userDb(a.customerId);
    expect((await db.from("profiles").select("id").eq("id", b.customerId)).data).toEqual([]);
    expect((await db.from("ledger_entries").select("id")).data).toEqual([]);
    expect((await db.from("operator_earnings").select("id")).data).toEqual([]);
    expect((await db.from("webhook_events").select("id")).error).not.toBeNull();
  });
  it("a customer cannot change their own price or status directly", async () => {
    const db = userDb(a.customerId);
    const r = await db.from("subscriptions").update({ monthly_price_pence: 1 }).eq("id", a.subscriptionId).select();
    expect(r.error).not.toBeNull();
    const [row] = await sql<{ monthly_price_pence: string }>(`select monthly_price_pence from subscriptions where id = $1`, [a.subscriptionId]);
    expect(Number(row!.monthly_price_pence)).toBe(2000);
  });
  it("a customer cannot grant themselves a role", async () => {
    const r = await userDb(a.customerId).from("user_roles").insert({ user_id: a.customerId, role: "admin" });
    expect(r.error).not.toBeNull();
  });
  it("a customer cannot skip, cancel or change someone else's subscription", async () => {
    const db = userDb(a.customerId);
    expect((await db.rpc("cancel_subscription", { p_sub: b.subscriptionId, p_reason: "x" })).error?.message).toMatch(/not found/);
    expect((await db.rpc("change_bin_count", { p_sub: b.subscriptionId, p_bins: 5 })).error?.message).toMatch(/not found/);
    expect((await db.rpc("skip_job", { p_job: b.firstJobId, p_reason: null })).error?.message).toMatch(/not found/);
  });
  it("a customer can update only their own access instructions", async () => {
    const own = await userDb(a.customerId).from("property_access_instructions").update({ instructions: "Blue gate" }).eq("property_id", a.propertyId).select();
    expect(own.data).toHaveLength(1);
    const other = await userDb(a.customerId).from("property_access_instructions").update({ instructions: "hacked" }).eq("property_id", b.propertyId).select();
    expect(other.data).toEqual([]);
  });
  it("anonymous visitors cannot read personal data", async () => {
    const db = anonDb();
    for (const t of ["profiles", "properties", "subscriptions", "jobs", "payment_transactions"] as const) {
      const r = await db.from(t).select("*").limit(1);
      expect(r.data ?? []).toEqual([]);
    }
  });
});

describe("operator data isolation", () => {
  it("an operator sees only jobs on their routes, and those properties", async () => {
    const db = userDb(w.operatorId);
    const jobs = await db.from("jobs").select("id,operator_id");
    expect(jobs.data!.length).toBeGreaterThan(0);
    expect(jobs.data!.every((j) => j.operator_id === w.operatorId)).toBe(true);
    const props = await db.from("properties").select("id");
    expect(props.data!.map((p) => p.id)).toContain(a.propertyId);
    const other = userDb(w.otherOperatorId);
    expect((await other.from("jobs").select("id")).data).toEqual([]);
    expect((await other.from("properties").select("id")).data).toEqual([]);
  });
  it("an operator cannot read customers' payments or the ledger", async () => {
    const db = userDb(w.operatorId);
    expect((await db.from("payment_transactions").select("id")).data).toEqual([]);
    expect((await db.from("ledger_entries").select("id")).data).toEqual([]);
    expect((await db.from("subscriptions").select("id")).data).toEqual([]);
  });
  it("an operator cannot read QR sticker tokens", async () => {
    expect((await userDb(w.operatorId).from("job_qr_tokens").select("token")).data).toEqual([]);
  });
  it("an operator cannot complete another operator's job", async () => {
    const r = await userDb(w.otherOperatorId).rpc("complete_job", { p_job: a.firstJobId, p_method: "photo", p_submission_id: crypto.randomUUID(), p_photo_path: `${a.firstJobId}/x.jpg` });
    expect(r.error?.message).toMatch(/not found/);
  });
  it("storage: only the assigned operator may upload proof for a job", async () => {
    await expect(asUser(w.otherOperatorId, `insert into storage.objects (bucket_id, name) values ('job-proofs', $1)`, [`${a.firstJobId}/evil.jpg`])).rejects.toThrow(/row-level security/);
    await expect(asUser(w.operatorId, `insert into storage.objects (bucket_id, name) values ('job-proofs', $1) returning id`, [`${a.firstJobId}/ok.jpg`])).resolves.toHaveLength(1);
    const seen = await asUser<{ name: string }>(b.customerId, `select name from storage.objects where bucket_id = 'job-proofs' and name = $1`, [`${a.firstJobId}/ok.jpg`]);
    expect(seen).toEqual([]);
    const own = await asUser<{ name: string }>(a.customerId, `select name from storage.objects where bucket_id = 'job-proofs' and name = $1`, [`${a.firstJobId}/ok.jpg`]);
    expect(own).toHaveLength(1);
  });
});

describe("admin permissions", () => {
  it("non-admins cannot run admin functions", async () => {
    for (const id of [a.customerId, w.operatorId]) {
      const db = userDb(id);
      expect((await db.rpc("set_area_status", { p_area: w.areaId, p_status: "paused", p_reason: null })).error?.message).toMatch(/admin only/);
      expect((await db.rpc("preview_reschedule", { p_reason: "x", p_date: "2027-01-05", p_shift_days: 2, p_route_templates: null })).error?.message).toMatch(/admin only/);
      expect((await db.rpc("admin_metrics", { p_days: 30 })).error?.message).toMatch(/forbidden/);
      expect((await db.rpc("record_refund", { p_payment: a.subscriptionId, p_job: null, p_amount: 1, p_reason: "x", p_provider_refund_id: null })).error).not.toBeNull();
    }
  });
  it("admins can read operational records and run admin functions", async () => {
    const db = userDb(adminId);
    expect((await db.from("subscriptions").select("id").in("id", [a.subscriptionId, b.subscriptionId])).data).toHaveLength(2);
    const m = await db.rpc("admin_metrics", { p_days: 30 });
    expect(m.error).toBeNull();
    expect((m.data as { subscribers: number }).subscribers).toBeGreaterThan(0);
  });
  it("service-only functions refuse signed-in users", async () => {
    for (const fn of ["record_payment", "activate_subscription", "create_pending_subscription", "release_available_earnings"] as const) {
      const r = await userDb(adminId).rpc(fn as "release_available_earnings");
      expect(r.error).not.toBeNull();
    }
  });
});

describe("immutable financial records", () => {
  it("ledger and audit rows cannot be updated or deleted, even by the database owner", async () => {
    await sql(`select post_ledger('test', '[{"account":"customer_revenue","amount":-5},{"account":"provider_clearing_stripe","amount":5}]')`);
    await expect(sql(`update ledger_entries set amount_pence = 1`)).rejects.toThrow(/append-only/);
    await expect(sql(`delete from ledger_entries`)).rejects.toThrow(/append-only/);
    await sql(`select audit('test', 'test', null, null, '{}'::jsonb)`);
    await expect(sql(`delete from audit_logs`)).rejects.toThrow(/append-only/);
    await expect(sql(`truncate ledger_entries`)).rejects.toThrow(/append-only/);
  });
  it("unbalanced ledger postings are rejected", async () => {
    await expect(sql(`select post_ledger('test', '[{"account":"customer_revenue","amount":-5}]')`)).rejects.toThrow(/does not balance/);
  });
});

describe("database function access", () => {
  // Security-definer functions skip row-level security, so each one that signed-out visitors can call must be listed here on purpose.
  const PUBLIC = ["check_availability", "has_role", "is_admin", "is_service_role", "is_staff", "normalise_postcode", "platform_share", "postcode_sector", "price_table",
    "public_reviews", "quote_service", "require_admin", "required_checks", "service_dates", "services_for_postcode", "settings", "uk_today", "unsubscribe_by_token"];
  it("only the listed functions can be called without signing in", async () => {
    const rows = await sql<{ name: string }>(`select distinct p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prorettype <> 'trigger'::regtype and has_function_privilege('anon', p.oid, 'execute') order by 1`);
    expect(rows.map((r) => r.name).filter((n) => !PUBLIC.includes(n))).toEqual([]);
  });
  it("signed-in users can run every helper that a table's indexes, checks, defaults and policies rely on", async () => {
    const rows = await sql<{ fn: string }>(`select distinct p.oid::regprocedure::text as fn from pg_depend d join pg_proc p on p.oid = d.refobjid and d.refclassid = 'pg_proc'::regclass
      where p.pronamespace = 'public'::regnamespace and d.classid in ('pg_class'::regclass, 'pg_constraint'::regclass, 'pg_attrdef'::regclass, 'pg_policy'::regclass)
        and not has_function_privilege('authenticated', p.oid, 'execute')`);
    expect(rows).toEqual([]);
    const { error } = await userDb(a.customerId).from("profiles").update({ phone: "07700 900888" }).eq("id", a.customerId);
    expect(error).toBeNull();
  });
  it("money and matching internals are refused to signed-in customers", async () => {
    const db = userDb(a.customerId);
    const internal = ["record_payment", "record_refund", "confirm_partner", "send_offers", "start_subscription", "sweep_bookings", "deactivate_mandate", "active_mandate", "commission_for", "recalculate_route", "enqueue_task"];
    const rows = await sql<{ name: string }>(`select distinct p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = any($1) and has_function_privilege('authenticated', p.oid, 'execute')`, [internal]);
    expect(rows).toEqual([]);
    const { error } = await db.rpc("commission_for" as never, { p_product: a.subscriptionId, p_operator: a.customerId } as never);
    expect(error?.code).toBe("42501");
  });
});
