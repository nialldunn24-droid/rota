import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { processStripeEvent } from "@/lib/payments/stripe/process";
import { runTask, type TaskDeps } from "@/lib/services/tasks";
import type { GoCardlessApi } from "@/lib/payments/gocardless/api";
import { processGoCardlessEvent } from "@/lib/payments/gocardless/process";
import { anonDb, ledgerBalanced, makeUser, pool, serviceDb, sql, uploadProof, userDb } from "./harness";

const db = serviceDb();
// Completed jobs can't be backdated, so earnings are releasable as soon as the customer's money clears.
beforeAll(() => sql(`update platform_settings set earning_release_days = 0`));
afterAll(() => pool.end());

type Job = { id: string; service_date: string; status: string; operator_id: string; gross_value_pence: string; commission_bps: number; cycle_index: number };
const product = async (slug: string) => (await sql<{ id: string }>(`select id from service_products where slug = $1`, [slug]))[0]!.id;
const frequency = async (slug: string, days: number) => (await sql<{ id: string }>(`select f.id from service_frequencies f join service_products p on p.id = f.product_id where p.slug = $1 and f.interval_days = $2`, [slug, days]))[0]!.id;
let districtNo = 10;
/** A postcode district no other test uses. */
const district = () => `ZZ${districtNo++}`;

async function partner(areas: string[], services: Record<string, [number | null, number?]>, opts: { checks?: string[]; perDay?: number } = {}) {
  const id = await makeUser(`p-${randomUUID().slice(0, 8)}@test.rota`, "operator");
  const checks = opts.checks ?? ["identity", "right_to_work", "public_liability", "waste_carrier", "dbs_basic"];
  await sql(`insert into operator_profiles (user_id, display_name, business_name, working_days, max_jobs_per_day) values ($1::uuid, 'Biz', 'Biz ' || left($1::uuid::text, 4), '{1,2,3,4,5,6,7}', $2)`, [id, opts.perDay ?? 6]);
  await sql(`insert into partner_checks (operator_id, requirement_key, status, verified_at) select $1, k, 'verified', now() from unnest($2::text[]) k`, [id, checks]);
  await sql(`update operator_profiles set status = 'approved' where user_id = $1`, [id]);
  for (const [slug, [base, unit]] of Object.entries(services))
    await sql(`insert into partner_services (operator_id, product_id, status, base_price_pence, unit_price_pence) values ($1, $2, 'approved', $3, $4)`, [id, await product(slug), base, unit ?? 0]);
  await sql(`insert into partner_areas (operator_id, code) select $1, unnest($2::text[])`, [id, areas]);
  return id;
}

async function customer(d: string, opts: { mandate?: boolean } = {}) {
  const id = await makeUser(`c-${randomUUID().slice(0, 8)}@test.rota`);
  const { data, error } = await userDb(id).rpc("save_property", { p_id: null, p: { address_line1: "12 Test Street", town: "Testtown", postcode: `${d} 4AB`, instructions: "Side gate", gate_code: "4411" } });
  if (error) throw new Error(error.message);
  if (opts.mandate) await sql(`insert into customer_mandates (customer_id, gocardless_mandate_id) values ($1, $2)`, [id, `MD${randomUUID().slice(0, 10)}`]);
  return { id, property: data as unknown as string };
}

const inDays = async (n: number) => (await sql<{ d: string }>(`select (uk_today() + $1::int)::text d`, [n]))[0]!.d;
const LAWN = { size: "medium", areas: "both", condition: "kept", waste: "brown_bin" };
const GUTTER = { property: "semi", storeys: "2", side: "both" };
const APPROVAL = "I approve this price for this service";

async function book(c: { id: string; property: string }, slug: string, answers: Record<string, unknown>, price: number, o: { days?: number; date?: number; operator?: string } = {}) {
  return userDb(c.id).rpc("create_booking", {
    p_property: c.property, p_product: await product(slug), p_frequency: o.days ? await frequency(slug, o.days) : null, p_date: await inDays(o.date ?? 7),
    p_answers: answers as never, p_operator: o.operator ?? null, p_expected_price: price, p_approval_text: APPROVAL,
  });
}
const offerFor = async (request: string, op: string) => (await sql<{ id: string; status: string }>(`select id, status from booking_offers where request_id = $1 and operator_id = $2`, [request, op]))[0];
const accept = async (request: string, op: string) => userDb(op).rpc("respond_to_offer", { p_offer: (await offerFor(request, op))!.id, p_accept: true });
const jobsOf = (request: string) => sql<Job>(`select id, service_date::text, status, operator_id, gross_value_pence, commission_bps, cycle_index from jobs where request_id = $1 order by service_date, cycle_index`, [request]);
const today = (job: string) => sql(`update jobs set service_date = uk_today() where id = $1`, [job]);

function fakeDeps() {
  const charges = new Map<string, { id: string; amountPence: number; metadata: Record<string, string> }>();
  const refunds = new Map<string, { id: string; amountPence: number }>();
  const gc = {
    async createPayment(i: { amountPence: number; metadata: Record<string, string> }, key: string) {
      if (!charges.has(key)) charges.set(key, { id: `PM${randomUUID().slice(0, 8)}`, amountPence: i.amountPence, metadata: i.metadata });
      return { id: charges.get(key)!.id, chargeDate: null };
    },
    async getPayment(id: string) {
      const c = [...charges.values()].find((x) => x.id === id)!;
      return { id, amount: c.amountPence, currency: "GBP", status: "", charge_date: null, metadata: c.metadata, links: {} };
    },
  } as unknown as GoCardlessApi;
  const deps: TaskDeps = {
    messaging: { appUrl: "https://rota.test", sendSms: async () => ({ id: "s" }), sendEmail: async () => ({ id: "e" }), smsConfigured: false, emailConfigured: false },
    gocardless: gc,
    refundCard: async (i, key) => { if (!refunds.has(key)) refunds.set(key, { id: `re_${randomUUID().slice(0, 8)}`, amountPence: i.amountPence }); return refunds.get(key)!; },
  };
  return { deps, gc, charges, refunds };
}
async function runNamed(deps: TaskDeps, dedupe: string) {
  const [t] = await sql<{ id: string; task_type: string; payload: unknown; dedupe_key: string }>(`select * from background_tasks where dedupe_key = $1`, [dedupe]);
  if (!t) throw new Error(`no task ${dedupe}`);
  return runTask(db, deps, t);
}
async function complete(op: string, job: string) {
  await today(job);
  return userDb(op).rpc("complete_job", { p_job: job, p_method: "photo", p_submission_id: randomUUID(), p_photo_path: await uploadProof(job) });
}
const checkoutPaid = (orderId: string, amount: number) => ({ id: `evt_${randomUUID().slice(0, 8)}`, type: "checkout.session.completed", created: Math.floor(Date.now() / 1000),
  data: { object: { id: "cs", payment_status: "paid", payment_intent: `pi_${orderId}`, amount_total: amount, customer: null, metadata: { service_order_id: orderId } } } }) as unknown as Stripe.Event;

describe("Availability", () => {
  it("shows a service only where an approved, checked and active partner covers the postcode", async () => {
    const d = district();
    const op = await partner([d], { "hedge-trimming": [4500], "lawn-mowing": [null] });
    const at = async (pc: string) => {
      const { data } = await anonDb().rpc("services_for_postcode", { p_postcode: pc });
      const rows = data as unknown as { product_id: string; mode: string | null; from_price_pence: number }[];
      const names = new Map((await sql<{ id: string; slug: string }>(`select id, slug from service_products`)).map((p) => [p.id, p.slug]));
      return rows.filter((r) => r.mode).map((r) => names.get(r.product_id)).sort();
    };
    expect(await at(`${d} 4AB`)).toEqual(["hedge-trimming", "lawn-mowing"]);
    expect(await at("ZZ99 9ZZ")).toEqual([]);
    expect(await at("not a postcode")).toEqual([]);
    await sql(`update partner_services set status = 'pending' where operator_id = $1 and product_id = $2`, [op, await product("hedge-trimming")]);
    expect(await at(`${d} 4AB`)).toEqual(["lawn-mowing"]);
    // Insurance lapsing takes the partner off the site by itself.
    await sql(`update partner_checks set expires_on = uk_today() - 1 where operator_id = $1 and requirement_key = 'public_liability'`, [op]);
    expect(await at(`${d} 4AB`)).toEqual([]);
  });

  it("matches a sector, a district and a radius, and asks more of some services than others", async () => {
    const d = district();
    const op = await partner([`${d} 4`], { "garden-tidy-up": [7000, 3000], "lawn-mowing": [null] }, { checks: ["identity", "right_to_work", "public_liability"] });
    const count = async (slug: string, pc: string, lat: number | null = null, lng: number | null = null) =>
      Number((await sql<{ n: string }>(`select count(*) n from eligible_partners($1, $2, $3, $4)`, [await product(slug), pc, lat, lng]))[0]!.n);
    expect(await count("lawn-mowing", `${d} 4AB`)).toBe(1);
    expect(await count("lawn-mowing", `${d} 5AB`)).toBe(0);
    expect(await count("garden-tidy-up", `${d} 4AB`)).toBe(0); // no waste carrier registration
    await sql(`update operator_profiles set radius_miles = 5, home_lat = 60.1, home_lng = -1.2 where user_id = $1`, [op]);
    expect(await count("lawn-mowing", "ZZ98 1AA", 60.12, -1.2)).toBe(1);
    expect(await count("lawn-mowing", "ZZ98 1AA", 61.1, -1.2)).toBe(0);
  });

  it("counts demand without storing who searched", async () => {
    const d = district();
    await sql(`select record_demand($1, null, true)`, [`${d} 4AB`]);
    await sql(`select record_demand($1, null, false)`, [`${d} 4CD`]);
    expect(await sql(`select sector, searches, uncovered from demand_searches where district = $1`, [d])).toEqual([{ sector: `${d} 4`, searches: 2, uncovered: 1 }]);
  });
});

describe("Pricing and questionnaires", () => {
  let d: string, op: string, c: { id: string; property: string };
  beforeAll(async () => { d = district(); op = await partner([d], { "lawn-mowing": [null], "weeding": [3000, 2500] }); c = await customer(d); });

  it("prices from the server, and refuses a price the customer wasn't shown", async () => {
    // £25 × 1.3 for a medium lawn × 0.9 fortnightly
    const { data } = await anonDb().rpc("quote_service", { p_product: await product("lawn-mowing"), p_postcode: `${d} 4AB`, p_lat: null, p_lng: null, p_answers: LAWN, p_frequency: await frequency("lawn-mowing", 14) });
    expect(data).toMatchObject({ source: "platform", options: [{ price_pence: 2925 }] });
    expect((await book(c, "lawn-mowing", LAWN, 1)).error?.message).toMatch(/^price_changed/);
  });
  it("charges extra units beyond those included, at the chosen partner's own price", async () => {
    const { data } = await anonDb().rpc("quote_service", { p_product: await product("weeding"), p_postcode: `${d} 4AB`, p_lat: null, p_lng: null, p_answers: { hours: 3 } });
    expect(data).toMatchObject({ source: "partner", options: [{ operator_id: op, price_pence: 8000 }] });
  });
  it("enforces required answers, ranges and real options", async () => {
    expect((await book(c, "weeding", { hours: 2 }, 5500, { operator: op })).error?.message).toMatch(/^answer_required/);
    expect((await book(c, "weeding", { hours: 99, description: "Beds" }, 5500, { operator: op })).error?.message).toMatch(/^answer_invalid/);
    expect((await book(c, "lawn-mowing", { ...LAWN, size: "free" }, 1)).error?.message).toMatch(/^answer_invalid/);
  });
  it("rejects photos that aren't the customer's own uploads", async () => {
    const other = await customer(d);
    const r = await book(c, "hedge-trimming", { length: "short", height: "low", photos: [`${other.id}/x.jpg`] }, 1, { operator: op });
    expect(r.error?.message).toMatch(/^answer_invalid/);
  });
  it("won't book another customer's home", async () => {
    const other = await customer(d);
    expect((await book({ id: other.id, property: c.property }, "lawn-mowing", LAWN, 3250)).error?.message).toMatch(/property not found/);
  });
});

describe("One-off journey: request, accept, pay, complete, earn", () => {
  it("goes to every suitable partner, one accepts, and it is confirmed only when Stripe says it is paid", async () => {
    const d = district();
    const [a, b] = await Promise.all([partner([d], { "lawn-mowing": [null] }), partner([d], { "lawn-mowing": [null] })]);
    const unsuitable = await partner([d], { "hedge-trimming": [4500] });
    const c = await customer(d);
    const r = await book(c, "lawn-mowing", LAWN, 3250);
    expect(r.error).toBeNull();
    const req = r.data!;
    expect(req).toMatchObject({ status: "open", payment_method: "stripe_card" });
    expect(await offerFor(req.id, unsuitable)).toBeUndefined();

    // Before acceptance a partner sees the district, never the address, name or contact details.
    const { data: seen } = await userDb(a).rpc("partner_requests");
    const mine = (seen as unknown as Record<string, unknown>[]).find((x) => x.request_id === req.id)!;
    expect(mine).toMatchObject({ stage: "new", district: d, price_pence: 3250, earning_pence: 2437 });
    expect(JSON.stringify(mine)).not.toMatch(/Test Street|Test Person|4AB|@test/);
    expect((await userDb(a).from("booking_requests").select("id").eq("id", req.id)).data).toEqual([]);
    expect((await userDb(a).from("properties").select("id").eq("id", c.property)).data).toEqual([]);

    // Both tap accept at the same moment.
    const results = await Promise.all([accept(req.id, a), accept(req.id, b)]);
    expect(results.filter((x) => !x.error)).toHaveLength(1);
    expect(results.find((x) => x.error)!.error!.message).toMatch(/^offer_closed/);
    const winner = results[0]!.error ? b : a;
    expect(await sql(`select operator_id from booking_offers where request_id = $1 and status = 'accepted'`, [req.id])).toEqual([{ operator_id: winner }]);

    // Accepted, not paid: no job exists.
    const [order] = await sql<{ id: string; status: string }>(`select id, status from service_orders where request_id = $1`, [req.id]);
    expect(order!.status).toBe("awaiting_payment");
    expect(await jobsOf(req.id)).toHaveLength(0);

    const paid = checkoutPaid(order!.id, 3250);
    await processStripeEvent(db, paid);
    await processStripeEvent(db, paid);
    const jobs = await jobsOf(req.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ operator_id: winner, gross_value_pence: "3250", commission_bps: 2500, status: "scheduled" });
    expect(await sql(`select 1 from payment_transactions where service_order_id = $1`, [order!.id])).toHaveLength(1);

    // Now the address is available to the partner doing the work, and to nobody else. Contact details never are.
    expect((await userDb(winner).from("properties").select("address_line1").eq("id", c.property)).data).toEqual([{ address_line1: "12 Test Street" }]);
    expect((await userDb(winner === a ? b : a).from("properties").select("id").eq("id", c.property)).data).toEqual([]);
    expect((await userDb(winner).from("profiles").select("email").eq("id", c.id)).data).toEqual([]);

    const done = await complete(winner, jobs[0]!.id);
    expect(done.data).toMatchObject({ status: "completed", earning_pence: 2437 });
    const [e] = await sql(`select gross_pence, platform_share_pence, operator_share_pence, status from operator_earnings where job_id = $1`, [jobs[0]!.id]);
    expect(e).toEqual({ gross_pence: "3250", platform_share_pence: "813", operator_share_pence: "2437", status: "pending" });
    expect(await ledgerBalanced()).toBe(true);
  });

  it("offers one at a time when a service is set to sequential, and hands unmatched requests to the team", async () => {
    const d = district();
    await sql(`update service_products set distribution = 'sequential' where slug = 'gutter-clearing'`);
    try {
      const ops = [await partner([d], { "gutter-clearing": [null] }), await partner([d], { "gutter-clearing": [null] })];
      const c = await customer(d);
      const req = (await book(c, "gutter-clearing", GUTTER, 10450)).data!;
      const live = async () => (await sql<{ operator_id: string; id: string }>(`select operator_id, id from booking_offers where request_id = $1 and status = 'offered'`, [req.id]));
      const [first] = await live();
      expect(await live()).toHaveLength(1);
      await userDb(first!.operator_id).rpc("respond_to_offer", { p_offer: first!.id, p_accept: false, p_reason: "Busy" });
      const [second] = await live();
      expect(second!.operator_id).toBe(ops.find((o) => o !== first!.operator_id));
      // Second one never answers.
      await sql(`update booking_offers set expires_at = now() - interval '1 minute' where id = $1`, [second!.id]);
      await sql(`select sweep_bookings() from (select set_config('request.jwt.claims', '{"role":"service_role"}', false)) x`);
      expect(await sql(`select status from booking_requests where id = $1`, [req.id])).toEqual([{ status: "unmatched" }]);
      await sql(`update booking_requests set unmatched_at = now() - interval '2 days' where id = $1`, [req.id]);
      await db.rpc("sweep_bookings");
      expect(await sql(`select r.status, o.status as order_status from booking_requests r join service_orders o on o.request_id = r.id where r.id = $1`, [req.id])).toEqual([{ status: "unfilled", order_status: "cancelled" }]);
      expect(await sql(`select 1 from background_tasks where dedupe_key = $1`, [`booking_unfilled:${req.id}`])).toHaveLength(1);
    } finally { await sql(`update service_products set distribution = 'first_to_accept' where slug = 'gutter-clearing'`); }
  });

  it("respects daily capacity, counting accepted work that is still waiting for payment", async () => {
    const d = district();
    const op = await partner([d], { "lawn-mowing": [null] }, { perDay: 1 });
    const [c1, c2] = [await customer(d), await customer(d)];
    const r1 = (await book(c1, "lawn-mowing", LAWN, 3250)).data!, r2 = (await book(c2, "lawn-mowing", LAWN, 3250)).data!;
    expect((await accept(r1.id, op)).error).toBeNull();
    expect((await accept(r2.id, op)).error?.message).toMatch(/^not_eligible/);
    expect((await book(await customer(d), "lawn-mowing", LAWN, 3250)).error?.message).toMatch(/^not_available/);
  });

  it("frees an unpaid slot, and refunds money that arrives after the booking lapsed", async () => {
    const d = district();
    const op = await partner([d], { "lawn-mowing": [null] });
    const c = await customer(d);
    const req = (await book(c, "lawn-mowing", LAWN, 3250)).data!;
    await accept(req.id, op);
    const [order] = await sql<{ id: string }>(`select id from service_orders where request_id = $1`, [req.id]);
    // Leaving Stripe's page doesn't lose the slot while it is still held.
    await processStripeEvent(db, { type: "checkout.session.expired", data: { object: { metadata: { service_order_id: order!.id } } } } as unknown as Stripe.Event);
    expect(await sql(`select status from service_orders where id = $1`, [order!.id])).toEqual([{ status: "awaiting_payment" }]);
    await sql(`update booking_requests set pay_by = now() - interval '1 minute' where id = $1`, [req.id]);
    await db.rpc("sweep_bookings");
    expect(await sql(`select status from service_orders where id = $1`, [order!.id])).toEqual([{ status: "cancelled" }]);
    await processStripeEvent(db, checkoutPaid(order!.id, 3250));
    expect(await jobsOf(req.id)).toHaveLength(0);
    const f = fakeDeps();
    await runNamed(f.deps, `refund_order:${order!.id}`);
    await runNamed(f.deps, `refund_order:${order!.id}`);
    expect([...f.refunds.values()].map((x) => x.amountPence)).toEqual([3250]);
  });
});

describe("Recurring plans", () => {
  it("one account holds several services; visits repeat, charge once each, and pay the right partner", async () => {
    const d = district();
    const op = await partner([d], { "lawn-mowing": [null], "window-cleaning": [1800], "gutter-clearing": [null] });
    const c = await customer(d, { mandate: true });
    const lawn = (await book(c, "lawn-mowing", LAWN, 2925, { days: 14 })).data!;
    const windows = (await book(c, "window-cleaning", { property: "small", rear_access: true }, 1620, { days: 28, operator: op, date: 8 })).data!;
    const gutter = (await book(c, "gutter-clearing", GUTTER, 10450, { date: 9 })).data!;
    for (const r of [lawn, windows, gutter]) expect((await accept(r.id, op)).error).toBeNull();
    // With an active Direct Debit all three are confirmed on acceptance, side by side.
    expect(await sql(`select count(*)::int n from subscriptions where customer_id = $1 and status = 'active'`, [c.id])).toEqual([{ n: 2 }]);
    expect(await jobsOf(gutter.id)).toHaveLength(1);
    // The same service twice at one home is refused.
    expect((await book(c, "lawn-mowing", LAWN, 2925, { days: 14 })).error?.message).toMatch(/^already_subscribed/);

    const visits = await jobsOf(lawn.id);
    expect(visits.length).toBeGreaterThanOrEqual(4);
    expect((Date.parse(visits[1]!.service_date) - Date.parse(visits[0]!.service_date)) / 86400000).toBe(14);
    const [s] = await sql<{ id: string }>(`select id from subscriptions where request_id = $1`, [lawn.id]);
    await sql(`select generate_subscription_jobs($1)`, [s!.id]);
    await db.rpc("run_daily_maintenance");
    expect(await jobsOf(lawn.id)).toHaveLength(visits.length); // no duplicates

    const f = fakeDeps();
    await expect(complete(op, visits[0]!.id)).resolves.toMatchObject({ error: null });
    await runNamed(f.deps, `charge_visit:${visits[0]!.id}`);
    await runNamed(f.deps, `charge_visit:${visits[0]!.id}`);
    expect(f.charges.size).toBe(1);
    const charge = [...f.charges.values()][0]!;
    expect(charge.amountPence).toBe(2925);
    // Not payable to the partner until the bank confirms the customer's payment.
    const earning = () => sql(`select status from operator_earnings where job_id = $1`, [visits[0]!.id]);
    await db.rpc("release_available_earnings");
    expect(await earning()).toEqual([{ status: "pending" }]);
    const ev = { id: "EV1", created_at: "", resource_type: "payments", action: "confirmed", links: { payment: charge.id } };
    await processGoCardlessEvent(db, f.gc, ev as never);
    await processGoCardlessEvent(db, f.gc, ev as never);
    await db.rpc("release_available_earnings");
    expect(await earning()).toEqual([{ status: "available" }]);
    expect(await sql(`select status, amount_pence from payment_transactions where job_id = $1`, [visits[0]!.id])).toEqual([{ status: "confirmed", amount_pence: "2925" }]);
    expect(await ledgerBalanced()).toBe(true);
  });

  it("waits for a Direct Debit when there isn't one, and a lapsed plan never starts late", async () => {
    const d = district();
    const op = await partner([d], { "lawn-mowing": [null] });
    const c = await customer(d);
    const r1 = (await book(c, "lawn-mowing", LAWN, 2925, { days: 14 })).data!;
    await accept(r1.id, op);
    const [s1] = await sql<{ id: string; status: string }>(`select id, status from subscriptions where request_id = $1`, [r1.id]);
    expect(s1!.status).toBe("pending_mandate");
    expect(await jobsOf(r1.id)).toHaveLength(0);
    await sql(`update booking_requests set pay_by = now() - interval '1 minute' where id = $1`, [r1.id]);
    await db.rpc("sweep_bookings");
    const { data } = await db.rpc("activate_subscription", { p_sub: s1!.id, p_mandate_id: "MDlate" });
    expect(data).toMatchObject({ status: "cancelled" });
    expect(await jobsOf(r1.id)).toHaveLength(0);
    // The mandate is kept, so the next booking confirms straight away.
    const r2 = (await book(c, "lawn-mowing", LAWN, 2925, { days: 14 })).data!;
    expect(r2.payment_method).toBe("gocardless_mandate");
  });

  async function plan() {
    const d = district();
    const op = await partner([d], { "lawn-mowing": [null] });
    const c = await customer(d, { mandate: true });
    const r = (await book(c, "lawn-mowing", LAWN, 2925, { days: 14 })).data!;
    await accept(r.id, op);
    const [s] = await sql<{ id: string }>(`select id from subscriptions where request_id = $1`, [r.id]);
    return { op, c, r, sub: s!.id, me: userDb(c.id) };
  }

  it("pauses, resumes, skips, moves and changes frequency without duplicating or losing visits", async () => {
    const p = await plan();
    const before = await jobsOf(p.r.id);
    expect((await p.me.rpc("pause_subscription", { p_sub: p.sub, p_until: await inDays(25) })).error).toBeNull();
    const paused = await jobsOf(p.r.id);
    expect(paused.filter((j) => j.status === "skipped")).toHaveLength(2);
    expect((await p.me.rpc("resume_subscription", { p_sub: p.sub })).error).toBeNull();
    expect((await jobsOf(p.r.id)).map((j) => [j.service_date, j.status])).toEqual(before.map((j) => [j.service_date, j.status]));

    expect((await p.me.rpc("skip_job", { p_job: before[1]!.id })).error).toBeNull();
    const moved = await p.me.rpc("reschedule_visit", { p_job: before[0]!.id, p_date: await inDays(9) });
    expect(moved.data).toMatchObject({ service_date: await inDays(9) });
    await sql(`update jobs set service_date = uk_today() + 1 where id = $1`, [before[0]!.id]);
    expect((await p.me.rpc("reschedule_visit", { p_job: before[0]!.id, p_date: await inDays(10) })).error?.message).toMatch(/^reschedule_cutoff/);

    const weekly = await frequency("lawn-mowing", 7);
    const { data: price } = await p.me.rpc("frequency_price", { p_sub: p.sub, p_frequency: weekly });
    expect(price).toBe(2600);
    expect((await p.me.rpc("change_subscription_frequency", { p_sub: p.sub, p_frequency: weekly, p_expected_price: 2600 })).error).toBeNull();
    const live = (await jobsOf(p.r.id)).filter((j) => j.status === "scheduled");
    expect(live[0]!.id).toBe(before[0]!.id);
    expect(live[0]!.gross_value_pence).toBe("2925"); // the visit already booked keeps its agreed price
    expect(live.slice(1).every((j) => j.gross_value_pence === "2600")).toBe(true);
    const gaps = live.slice(1).map((j, i) => (Date.parse(j.service_date) - Date.parse(live[i]!.service_date)) / 86400000);
    expect(new Set(gaps)).toEqual(new Set([7]));
  });

  it("cancels one plan without touching the customer's others, and tells the partner", async () => {
    const p = await plan();
    expect((await p.me.rpc("cancel_booking", { p_request: p.r.id })).error).toBeNull();
    expect((await jobsOf(p.r.id)).every((j) => j.status === "cancelled")).toBe(true);
    expect(await sql(`select 1 from background_tasks where dedupe_key = $1`, [`partner_cancelled:${p.r.id}`])).toHaveLength(1);
    expect(await sql(`select status from customer_mandates where customer_id = $1`, [p.c.id])).toEqual([{ status: "active" }]);
  });

  it("holds visits after repeated failed payments and restores them when one clears", async () => {
    const p = await plan();
    const [cfg] = await sql<{ n: number }>(`select payment_failures_before_pause n from platform_settings`);
    const pay = (id: string, status: "failed" | "confirmed") => db.rpc("record_payment", { p_provider: "gocardless", p_provider_id: id, p_status: status, p_amount: 2925, p_customer: p.c.id, p_subscription: p.sub, p_order: null, p_charge_date: null });
    const live = (await jobsOf(p.r.id)).length;
    for (let i = 0; i < cfg!.n; i++) await pay(`${p.sub}-${i}`, "failed");
    expect((await jobsOf(p.r.id)).filter((j) => j.status === "scheduled")).toHaveLength(0);
    await pay(`${p.sub}-0`, "confirmed");
    expect((await jobsOf(p.r.id)).filter((j) => j.status === "scheduled")).toHaveLength(live);
  });
});

describe("Commission", () => {
  it("uses the most specific rule, snapshots it, and only admins can change it", async () => {
    const d = district();
    const admin = await makeUser(`a-${randomUUID().slice(0, 6)}@test.rota`, "admin");
    const op = await partner([d], { "hedge-trimming": [4500] });
    const pid = await product("hedge-trimming"), day = await inDays(0);
    const set = (who: string, bps: number) => userDb(who).rpc("admin_set_commission", { p_product: pid, p_operator: op, p_bps: bps, p_effective_from: day, p_note: "Agreed rate" });
    expect((await set(op, 0)).error?.message).toMatch(/forbidden/);
    expect((await userDb(op).from("commission_rules").insert({ operator_id: op, commission_bps: 0 })).error).not.toBeNull();
    expect((await userDb(op).from("partner_services").update({ status: "approved" }).eq("operator_id", op)).error).not.toBeNull();
    expect((await set(admin, 2000)).error).toBeNull();
    const c = await customer(d, { mandate: true });
    const r = (await book(c, "hedge-trimming", { length: "short", height: "low" }, 4500, { operator: op })).data!;
    await accept(r.id, op);
    await set(admin, 3000);
    const [j] = await jobsOf(r.id);
    expect(j!.commission_bps).toBe(2000); // terms agreed at acceptance stand
    expect(await sql(`select commission_for($1, $2) c, commission_for($1, null) std`, [pid, op])).toEqual([{ c: 3000, std: 2500 }]);
  });
});

describe("Partner applications", () => {
  it("can't be submitted incomplete, needs approval, and service approval follows each service's own checks", async () => {
    const id = await makeUser(`new-${randomUUID().slice(0, 6)}@test.rota`), admin = await makeUser(`a-${randomUUID().slice(0, 6)}@test.rota`, "admin");
    const me = userDb(id), d = district();
    const business = { business_name: "Clear View", legal_form: "sole_trader", contact_name: "Sam Lee", contact_email: "sam@example.com", contact_phone: "07700 900123", address_line1: "1 High St", town: "Durham", description: "Windows and gutters." };
    expect((await me.rpc("partner_save_business", { p: business })).error).toBeNull();
    expect((await me.rpc("partner_submit_application", { p_terms_version: "1" })).error?.message).toMatch(/^application_incomplete/);
    for (const [slug, price] of [["window-cleaning", 1500], ["gutter-clearing", null], ["domestic-cleaning", 3500]] as const)
      expect((await me.rpc("partner_save_service", { p_product: await product(slug), p_base: price, p_unit: 0, p_active: true, p_one_off: true, p_recurring: true })).error).toBeNull();
    expect((await me.rpc("partner_save_coverage", { p_codes: [d.toLowerCase()], p_radius: null, p_base_postcode: "DH1 4EL", p_lat: null, p_lng: null })).error).toBeNull();
    for (const k of ["identity", "right_to_work", "public_liability", "dbs_basic"]) {
      const path = `${id}/${k}.pdf`;
      await sql(`insert into storage.objects (bucket_id, name) values ('operator-documents', $1)`, [path]);
      expect((await me.rpc("partner_add_document", { p_requirement: k, p_path: path, p_expires: k === "public_liability" ? await inDays(200) : null })).error).toBeNull();
    }
    expect((await me.rpc("partner_submit_application", { p_terms_version: "1" })).error).toBeNull();
    expect((await me.rpc("admin_set_operator_status", { p_operator: id, p_status: "approved" })).error?.message).toMatch(/forbidden/);

    const a = userDb(admin);
    expect((await a.rpc("admin_set_operator_status", { p_operator: id, p_status: "approved" })).error?.message).toMatch(/^vetting_incomplete/);
    for (const k of ["identity", "right_to_work", "public_liability"])
      expect((await a.rpc("admin_set_partner_check", { p_operator: id, p_requirement: k, p_status: "verified", p_expires: k === "public_liability" ? await inDays(200) : null, p_note: null })).error).toBeNull();
    expect((await a.rpc("admin_set_operator_status", { p_operator: id, p_status: "approved" })).error).toBeNull();
    const st = await sql<{ slug: string; status: string }>(`select p.slug, s.status from partner_services s join service_products p on p.id = s.product_id where operator_id = $1 order by 1`, [id]);
    // Home cleaning still waits for its DBS check; outdoor work doesn't need one.
    expect(st).toEqual([{ slug: "domestic-cleaning", status: "pending" }, { slug: "gutter-clearing", status: "approved" }, { slug: "window-cleaning", status: "approved" }]);
    // Adding a service later needs its own approval.
    await me.rpc("partner_save_service", { p_product: await product("lawn-mowing"), p_base: null, p_unit: 0, p_active: true, p_one_off: true, p_recurring: true });
    expect(await sql(`select status from partner_services where operator_id = $1 and product_id = $2`, [id, await product("lawn-mowing")])).toEqual([{ status: "pending" }]);
  });
});

describe("Messages, reviews, problems and staff handling", () => {
  it("keeps each conversation, review and report to the people involved", async () => {
    const d = district();
    const [op, stranger, op2] = [await partner([d], { "lawn-mowing": [null] }), await customer(d), await partner([district()], { "lawn-mowing": [null] })];
    const c = await customer(d, { mandate: true }), admin = await makeUser(`a-${randomUUID().slice(0, 6)}@test.rota`, "admin");
    const r = (await book(c, "lawn-mowing", LAWN, 3250)).data!;
    expect((await userDb(c.id).rpc("send_booking_message", { p_request: r.id, p_body: "Hi" })).error).not.toBeNull(); // no partner yet
    await accept(r.id, op);
    expect((await userDb(c.id).rpc("send_booking_message", { p_request: r.id, p_body: "The dog is friendly" })).error).toBeNull();
    expect((await userDb(op).from("booking_messages").select("body").eq("request_id", r.id)).data).toEqual([{ body: "The dog is friendly" }]);
    expect((await userDb(stranger.id).from("booking_messages").select("body").eq("request_id", r.id)).data).toEqual([]);
    expect((await userDb(stranger.id).rpc("send_booking_message", { p_request: r.id, p_body: "Hi" })).error).not.toBeNull();

    const [j] = await jobsOf(r.id);
    expect((await userDb(c.id).rpc("leave_review", { p_job: j!.id, p_rating: 5, p_comment: "Great" })).error).not.toBeNull();
    await complete(op, j!.id);
    expect((await userDb(stranger.id).rpc("leave_review", { p_job: j!.id, p_rating: 1, p_comment: null })).error).not.toBeNull();
    expect((await userDb(c.id).rpc("leave_review", { p_job: j!.id, p_rating: 5, p_comment: "Great" })).error).toBeNull();
    expect((await userDb(c.id).rpc("leave_review", { p_job: j!.id, p_rating: 1, p_comment: null })).error).not.toBeNull();

    // An open complaint holds the partner's money even once the customer's payment has cleared.
    const t = (await userDb(c.id).rpc("open_ticket", { p_request: r.id, p_job: j!.id, p_kind: "quality", p_body: "Missed the back lawn" })).data!;
    const f = fakeDeps();
    const [o] = await sql<{ id: string }>(`select id from service_orders where request_id = $1`, [r.id]);
    await runNamed(f.deps, `charge_one_off:${o!.id}`);
    await processGoCardlessEvent(db, f.gc, { id: "E", created_at: "", resource_type: "payments", action: "confirmed", links: { payment: [...f.charges.values()][0]!.id } } as never);
    await db.rpc("release_available_earnings");
    expect(await sql(`select status from operator_earnings where job_id = $1`, [j!.id])).toEqual([{ status: "pending" }]);
    expect((await userDb(stranger.id).from("support_tickets").select("id").eq("id", t.id)).data).toEqual([]);
    expect((await userDb(op).rpc("admin_update_ticket", { p_ticket: t.id, p_status: "resolved", p_message: "x", p_internal: false })).error?.message).toMatch(/forbidden/);
    await userDb(admin).rpc("admin_update_ticket", { p_ticket: t.id, p_status: "in_progress", p_message: "Called partner", p_internal: true });
    expect((await userDb(c.id).from("support_ticket_messages").select("body").eq("ticket_id", t.id)).data).toEqual([]);
    expect((await userDb(admin).rpc("admin_update_ticket", { p_ticket: t.id, p_status: "resolved", p_message: "Partner returned and finished", p_internal: false })).error).toBeNull();
    await db.rpc("release_available_earnings");
    expect(await sql(`select status from operator_earnings where job_id = $1`, [j!.id])).toEqual([{ status: "available" }]);
    // Reassignment only to someone who actually qualifies.
    expect((await userDb(admin).rpc("admin_assign_booking", { p_request: r.id, p_operator: op2, p_reason: "Cover" })).error?.message).toMatch(/^not_eligible/);
  });

  it("lets staff move a plan to another partner, with future visits and commission following", async () => {
    const d = district();
    const [a, b] = [await partner([d], { "lawn-mowing": [null] }), await partner([d], { "lawn-mowing": [null] })];
    const c = await customer(d, { mandate: true }), admin = await makeUser(`a-${randomUUID().slice(0, 6)}@test.rota`, "admin");
    const r = (await book(c, "lawn-mowing", LAWN, 2925, { days: 14 })).data!;
    await accept(r.id, a);
    expect((await userDb(admin).rpc("admin_assign_booking", { p_request: r.id, p_operator: b, p_reason: "Partner ill" })).error).toBeNull();
    expect((await jobsOf(r.id)).every((j) => j.operator_id === b)).toBe(true);
    expect((await userDb(a).from("properties").select("id").eq("id", c.property)).data).toEqual([]);
  });
});

describe("Service configuration", () => {
  it("an admin builds a new bookable service without code; nobody else can", async () => {
    const admin = await makeUser(`a-${randomUUID().slice(0, 6)}@test.rota`, "admin"), d = district();
    const a = userDb(admin);
    const [cat] = await sql<{ id: string }>(`select id from service_categories where slug = 'other-services'`);
    const p = { category_id: cat!.id, slug: `ironing-${d.toLowerCase()}`, name: "Ironing", booking_type: "both", pricing_source: "platform", included_units: 1, distribution: "first_to_accept", offer_expiry_hours: 24, requires_photo: false, featured: false, sort_order: 10 };
    expect((await userDb((await customer(d)).id).rpc("admin_save_product", { p_id: null, p })).error?.message).toMatch(/forbidden/);
    const { data: id, error } = await a.rpc("admin_save_product", { p_id: null, p });
    expect(error).toBeNull();
    const pid = id as unknown as string;
    expect((await a.rpc("admin_set_product_active", { p_id: pid, p_active: true })).error?.message).toMatch(/^service_not_ready/);
    await a.rpc("admin_set_service_price", { p_product: pid, p_base: 2000, p_unit: 0 });
    await a.rpc("admin_save_frequency", { p_product: pid, p_interval: 7, p_label: "Weekly", p_price_bps: 9000, p_active: true });
    await a.rpc("admin_save_question", { p_id: null, p_product: pid, p: { key: "load", label: "How much?", kind: "select", required: true, price_role: "multiplier", options: [{ value: "s", label: "Small", price_bps: 10000 }, { value: "l", label: "Large", price_bps: 15000 }] } });
    expect((await a.rpc("admin_set_product_active", { p_id: pid, p_active: true })).error).toBeNull();
    await partner([d], { [p.slug]: [null] });
    const { data: q } = await anonDb().rpc("quote_service", { p_product: pid, p_postcode: `${d} 4AB`, p_lat: null, p_lng: null, p_answers: { load: "l" }, p_frequency: await frequency(p.slug, 7) });
    expect(q).toMatchObject({ options: [{ price_pence: 2700 }] });
    const m = await a.rpc("marketplace_metrics", { p_days: 30 });
    expect(m.error).toBeNull();
    expect((await a.rpc("geography_report", { p_days: 90 })).error).toBeNull();
    expect((await a.rpc("revenue_by_service", { p_days: 90 })).error).toBeNull();
    expect((await anonDb().rpc("marketplace_metrics", { p_days: 30 })).error).not.toBeNull();
  });
});
