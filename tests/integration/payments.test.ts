import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processGoCardlessEvent } from "@/lib/payments/gocardless/process";
import type { GcPayment, GcRefund, GoCardlessApi } from "@/lib/payments/gocardless/api";
import type { GcEvent } from "@/lib/payments/gocardless/webhook";
import { processStripeEvent } from "@/lib/payments/stripe/process";
import { handleOnce } from "@/lib/services/webhook-events";
import { runPayouts, type TransferApi } from "@/lib/services/payouts";
import { ledgerBalanced, makeCustomer, makeDueToday, makeUser, makeWorld, pool, serviceDb, sql, uploadProof, userDb, type World } from "./harness";

/** In-memory GoCardless: records calls and honours idempotency keys like the real API. */
class FakeGc implements GoCardlessApi {
  payments = new Map<string, GcPayment>();
  billingRequests = new Map<string, { subscriptionId: string; mandate: string }>();
  subsByKey = new Map<string, string>();
  createSubscriptionCalls = 0;
  async getPayment(id: string) { const p = this.payments.get(id); if (!p) throw new Error("no payment"); return p; }
  async getBillingRequest(id: string) {
    const b = this.billingRequests.get(id)!;
    return { id, status: "fulfilled", metadata: { subscription_id: b.subscriptionId }, links: { customer: `CU${id}`, mandate_request_mandate: b.mandate } };
  }
  async createSubscription(_: unknown, key: string) {
    this.createSubscriptionCalls++;
    if (!this.subsByKey.has(key)) this.subsByKey.set(key, `SB${randomUUID().slice(0, 8)}`);
    return { id: this.subsByKey.get(key)! };
  }
  async updateSubscriptionAmount() {}
  async cancelSubscription() {}
  async pauseSubscription() {}
  async resumeSubscription() {}
  async retryPayment() {}
  async createPayment() { return { id: `PM${randomUUID().slice(0, 8)}`, chargeDate: null }; }
  async createRefund() { return { id: `RF${randomUUID().slice(0, 8)}` }; }
  refunds = new Map<string, GcRefund>();
  async getRefund(id: string) { const r = this.refunds.get(id); if (!r) throw new Error("no refund"); return r; }
}

const gcEvent = (resource_type: string, action: string, links: Record<string, string>, details?: GcEvent["details"]): GcEvent =>
  ({ id: `EV${randomUUID().slice(0, 10)}`, created_at: new Date().toISOString(), resource_type, action, links, details });

let w: World;
const db = serviceDb();
beforeAll(async () => { w = await makeWorld(); });
afterAll(() => pool.end());

async function deliverGc(gc: FakeGc, ev: GcEvent) {
  return handleOnce(db, "gocardless", { id: ev.id, type: `${ev.resource_type}.${ev.action}`, payload: ev }, () => processGoCardlessEvent(db, gc, ev));
}

describe("GoCardless: mandate setup", () => {
  it("activates a pending subscription once, creates one GoCardless subscription, and ignores duplicate deliveries", async () => {
    const gc = new FakeGc();
    const c = await makeCustomer(w, 2, { activate: false });
    const [before] = await sql<{ status: string }>(`select status from subscriptions where id = $1`, [c.subscriptionId]);
    expect(before!.status).toBe("pending_mandate");
    expect(await sql(`select 1 from jobs where subscription_id = $1`, [c.subscriptionId])).toHaveLength(0);

    gc.billingRequests.set("BR1" + c.subscriptionId.slice(0, 4), { subscriptionId: c.subscriptionId, mandate: "MD-abc" });
    const ev = gcEvent("billing_requests", "fulfilled", { billing_request: "BR1" + c.subscriptionId.slice(0, 4) });
    expect(await deliverGc(gc, ev)).toMatchObject({ status: "processed", result: "subscription_activated" });
    expect(await deliverGc(gc, ev)).toEqual({ status: "duplicate" });
    // Same fact, different event id (GoCardless can resend): still one subscription.
    expect(await deliverGc(gc, { ...ev, id: `EV${randomUUID().slice(0, 10)}` })).toMatchObject({ status: "processed" });

    const [s] = await sql<{ status: string; gocardless_mandate_id: string; gocardless_subscription_id: string }>(`select * from subscriptions where id = $1`, [c.subscriptionId]);
    expect(s).toMatchObject({ status: "active", gocardless_mandate_id: "MD-abc" });
    expect(gc.subsByKey.size).toBe(1);
    expect(gc.createSubscriptionCalls).toBe(1);
    expect(await sql(`select 1 from jobs where subscription_id = $1`, [c.subscriptionId])).not.toHaveLength(0);
    expect(await sql(`select 1 from webhook_events where provider = 'gocardless' and event_id = $1`, [ev.id])).toHaveLength(1);
  });
});

describe("GoCardless: payments", () => {
  it("records a confirmed payment once in the ledger, whatever order or how often events arrive", async () => {
    const gc = new FakeGc();
    const c = await makeCustomer(w, 1);
    await sql(`update subscriptions set gocardless_subscription_id = $2 where id = $1`, [c.subscriptionId, `SB-${c.subscriptionId}`]);
    gc.payments.set("PM-1" + c.subscriptionId, { id: "PM-1" + c.subscriptionId, amount: 1200, currency: "GBP", status: "confirmed", charge_date: "2026-12-29", links: { subscription: `SB-${c.subscriptionId}` } });
    const link = { payment: "PM-1" + c.subscriptionId };
    await deliverGc(gc, gcEvent("payments", "confirmed", link));
    await deliverGc(gc, gcEvent("payments", "submitted", link)); // late, out of order
    await deliverGc(gc, gcEvent("payments", "confirmed", link)); // re-sent with a new id
    await deliverGc(gc, gcEvent("payments", "paid_out", link));
    const [pt] = await sql<{ id: string; status: string }>(`select id, status from payment_transactions where provider_payment_id = $1`, [link.payment]);
    expect(pt!.status).toBe("paid_out");
    const ledger = await sql(`select * from ledger_entries where payment_transaction_id = $1`, [pt!.id]);
    expect(ledger).toHaveLength(2);
    expect(await ledgerBalanced()).toBe(true);
  });

  it("records a GoCardless refund once, only when GoCardless reports it paid", async () => {
    const gc = new FakeGc();
    const c = await makeCustomer(w, 1);
    await sql(`update subscriptions set gocardless_subscription_id = $2 where id = $1`, [c.subscriptionId, `SB-R${c.subscriptionId}`]);
    const pm = "PM-R" + c.subscriptionId;
    gc.payments.set(pm, { id: pm, amount: 1200, currency: "GBP", status: "confirmed", charge_date: "2026-12-29", links: { subscription: `SB-R${c.subscriptionId}` } });
    await deliverGc(gc, gcEvent("payments", "confirmed", { payment: pm }));
    gc.refunds.set("RF-" + pm, { id: "RF-" + pm, amount: 500, metadata: { reason: "Missed clean" }, links: { payment: pm } });
    expect(await deliverGc(gc, gcEvent("refunds", "created", { refund: "RF-" + pm }))).toMatchObject({ result: "ignored" });
    expect(await deliverGc(gc, gcEvent("refunds", "paid", { refund: "RF-" + pm }))).toMatchObject({ result: "refund_recorded" });
    await deliverGc(gc, gcEvent("refunds", "paid", { refund: "RF-" + pm })); // resent with a new id
    const rows = await sql<{ amount_pence: string; reason: string }>(`select amount_pence, reason from refunds where provider_refund_id = $1`, ["RF-" + pm]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reason: "Missed clean" });
    expect(Number(rows[0]!.amount_pence)).toBe(500);
    expect(await ledgerBalanced()).toBe(true);
  });

  it("marks the subscription past due on failure and pauses cleans after two consecutive failures", async () => {
    const gc = new FakeGc();
    const c = await makeCustomer(w, 1);
    await sql(`update subscriptions set gocardless_subscription_id = $2 where id = $1`, [c.subscriptionId, `SB-${c.subscriptionId}`]);
    for (const n of [1, 2]) {
      const id = `PM-f${n}-${c.subscriptionId}`;
      gc.payments.set(id, { id, amount: 1200, currency: "GBP", status: "failed", charge_date: "2026-12-29", links: { subscription: `SB-${c.subscriptionId}` } });
      const ev = gcEvent("payments", "failed", { payment: id }, { cause: "insufficient_funds", description: "Insufficient funds" });
      await deliverGc(gc, ev);
      await deliverGc(gc, ev); // duplicate must not double-count
      const [s] = await sql<{ status: string; consecutive_payment_failures: number }>(`select status, consecutive_payment_failures from subscriptions where id = $1`, [c.subscriptionId]);
      expect(s).toEqual({ status: "past_due", consecutive_payment_failures: n });
    }
    const scheduled = await sql(`select 1 from jobs where subscription_id = $1 and status = 'scheduled'`, [c.subscriptionId]);
    expect(scheduled).toHaveLength(0);
    expect(await sql(`select 1 from background_tasks where dedupe_key like 'payment_failed:%' and payload->>'profile_id' = $1`, [c.customerId])).toHaveLength(2);
    expect(await sql(`select 1 from ledger_entries where customer_id = $1`, [c.customerId])).toHaveLength(0);
  });

  it("a cancelled mandate puts the subscription past due", async () => {
    const c = await makeCustomer(w, 1);
    const [s] = await sql<{ gocardless_mandate_id: string }>(`select gocardless_mandate_id from subscriptions where id = $1`, [c.subscriptionId]);
    expect(await deliverGc(new FakeGc(), gcEvent("mandates", "cancelled", { mandate: s!.gocardless_mandate_id }))).toMatchObject({ result: "subscription_past_due" });
  });

  it("an unmatched payment is stored but reported as failed for retry, not silently accepted", async () => {
    const gc = new FakeGc();
    gc.payments.set("PM-x", { id: "PM-x", amount: 500, currency: "GBP", status: "confirmed", charge_date: null, links: {} });
    const r = await deliverGc(gc, gcEvent("payments", "confirmed", { payment: "PM-x" }));
    expect(r.status).toBe("failed");
    expect(await sql(`select 1 from payment_transactions where provider_payment_id = 'PM-x'`)).toHaveLength(0);
  });
});

function stripeEvent<T>(type: string, object: T, account?: string): Stripe.Event {
  return { id: `evt_${randomUUID().slice(0, 12)}`, type, created: Math.floor(Date.now() / 1000), data: { object }, account } as unknown as Stripe.Event;
}

describe("One-off services (Stripe)", () => {
  it("is scheduled only after verified payment, once, and refunds reverse the operator's earning", async () => {
    const c = await makeCustomer(w, 1);
    await sql(`update customer_mandates set status = 'inactive' where customer_id = $1`, [c.customerId]); // no mandate → card
    const [prod] = await sql<{ id: string }>(`select id from service_products where slug = 'gutter-clearing'`);
    const appr = await userDb(c.customerId).rpc("approve_service_order", { p_property: c.propertyId, p_product: prod!.id, p_approval_text: "I approve £95.00 for gutter clearing", p_campaign: null });
    expect(appr.error).toBeNull();
    const order = appr.data!;
    expect(order).toMatchObject({ status: "awaiting_payment", job_id: null, price_pence: 9500 });

    const session = { id: "cs_1", payment_status: "paid", payment_intent: `pi_${order.id}`, amount_total: 9500, customer: "cus_1", metadata: { service_order_id: order.id } };
    const ev = stripeEvent("checkout.session.completed", session);
    const deliver = (e: Stripe.Event) => handleOnce(db, "stripe", { id: e.id, type: e.type, payload: e }, () => processStripeEvent(db, e));
    expect(await deliver(ev)).toMatchObject({ result: "one_off_paid" });
    expect(await deliver(ev)).toEqual({ status: "duplicate" });
    await deliver(stripeEvent("checkout.session.completed", session)); // resent
    const [o] = await sql<{ status: string; job_id: string }>(`select status, job_id from service_orders where id = $1`, [order.id]);
    expect(o!.status).toBe("scheduled");
    expect(await sql(`select 1 from jobs where service_order_id = $1`, [order.id])).toHaveLength(1);

    // Complete the job, then refund in full.
    await makeDueToday(o!.job_id);
    const done = await userDb(w.operatorId).rpc("complete_job", { p_job: o!.job_id, p_method: "photo", p_submission_id: randomUUID(), p_photo_path: await uploadProof(o!.job_id) });
    expect(done.data).toMatchObject({ earning_pence: 7125 });
    const refund = { payment_intent: `pi_${order.id}`, refunds: { data: [{ id: `re_${order.id}`, amount: 9500, reason: "requested_by_customer", status: "succeeded" }] } };
    expect(await deliver(stripeEvent("charge.refunded", refund))).toMatchObject({ result: "refund_recorded" });
    expect(await deliver(stripeEvent("charge.refunded", refund))).toMatchObject({ status: "processed" }); // resent: no second refund
    expect(await sql(`select 1 from refunds where provider_refund_id = $1`, [`re_${order.id}`])).toHaveLength(1);
    // The same refund reported as its own object (current Stripe API versions) is not counted twice.
    expect(await deliver(stripeEvent("refund.updated", { id: `re_${order.id}`, amount: 9500, status: "succeeded", payment_intent: `pi_${order.id}`, metadata: {} }))).toMatchObject({ result: "refund_recorded" });
    expect(await deliver(stripeEvent("refund.updated", { id: "re_pending", amount: 100, status: "pending", payment_intent: `pi_${order.id}`, metadata: {} }))).toMatchObject({ result: "refund_not_succeeded" });
    expect(await sql(`select 1 from refunds where payment_transaction_id = (select id from payment_transactions where provider_payment_id = $1)`, [`pi_${order.id}`])).toHaveLength(1);
    const [e] = await sql<{ status: string }>(`select status from operator_earnings where job_id = $1`, [o!.job_id]);
    expect(e!.status).toBe("reversed");
    expect(await ledgerBalanced()).toBe(true);
  });

  it("an expired checkout cancels the unpaid order and never creates a job", async () => {
    const c = await makeCustomer(w, 1);
    await sql(`update customer_mandates set status = 'inactive' where customer_id = $1`, [c.customerId]);
    const [prod] = await sql<{ id: string }>(`select id from service_products where slug = 'driveway-cleaning'`);
    const { data: order } = await userDb(c.customerId).rpc("approve_service_order", { p_property: c.propertyId, p_product: prod!.id, p_approval_text: "I approve this one-off clean", p_campaign: null });
    await processStripeEvent(db, stripeEvent("checkout.session.expired", { metadata: { service_order_id: order!.id } }));
    const [o] = await sql<{ status: string; job_id: string | null }>(`select status, job_id from service_orders where id = $1`, [order!.id]);
    expect(o).toEqual({ status: "cancelled", job_id: null });
  });

  it("refuses an approval without explicit wording", async () => {
    const c = await makeCustomer(w, 1);
    const [prod] = await sql<{ id: string }>(`select id from service_products where slug = 'gutter-clearing'`);
    const r = await userDb(c.customerId).rpc("approve_service_order", { p_property: c.propertyId, p_product: prod!.id, p_approval_text: "", p_campaign: null });
    expect(r.error?.message).toMatch(/explicit approval/);
  });
});

describe("Operator payouts", () => {
  it("pays confirmed earnings exactly once, even when run repeatedly or after a failure", async () => {
    const pw = await makeWorld();
    const c = await makeCustomer(pw, 2);
    await makeDueToday(c.firstJobId);
    await userDb(pw.operatorId).rpc("complete_job", { p_job: c.firstJobId, p_method: "photo", p_submission_id: randomUUID(), p_photo_path: await uploadProof(c.firstJobId) });
    await sql(`insert into operator_payout_accounts (operator_id, stripe_account_id, payouts_enabled, transfers_capability) values ($1, $2, true, 'active')`, [pw.operatorId, `acct_${pw.operatorId.slice(0, 8)}`]);

    const calls: string[] = [];
    let failNext = true;
    const api: TransferApi = {
      async createTransfer(i) {
        calls.push(i.idempotencyKey);
        if (failNext) { failNext = false; throw new Error("insufficient platform balance"); }
        return { id: `tr_${i.idempotencyKey}` };
      },
    };
    const period = "2026-12-31";
    const mine = (r: Awaited<ReturnType<typeof runPayouts>>) => r.find((x) => x.operatorId === pw.operatorId);

    // Customer money not yet confirmed: nothing is due.
    expect(mine(await runPayouts(db, api, period))?.status).toBe("nothing_due");

    await sql(`select record_payment('gocardless', $1, 'confirmed', 2000, $2, $3, null, uk_today(), null, null)`, [`PM-p-${c.subscriptionId}`, c.customerId, c.subscriptionId]);
    expect(mine(await runPayouts(db, api, period))).toMatchObject({ status: "failed" });
    const retry = mine(await runPayouts(db, api, period));
    expect(retry).toMatchObject({ status: "created", amountPence: 1500 });
    expect(mine(await runPayouts(db, api, period))).toMatchObject({ status: "created", transferId: retry!.transferId });
    expect(calls).toHaveLength(2);
    expect(new Set(calls).size).toBe(2); // the retry used a fresh key

    const transfers = await sql<{ status: string; amount_pence: string }>(`select status, amount_pence from marketplace_transfers where operator_id = $1 order by created_at`, [pw.operatorId]);
    expect(transfers.map((t) => t.status)).toEqual(["failed", "created"]);
    const [e] = await sql<{ status: string }>(`select status from operator_earnings where job_id = $1`, [c.firstJobId]);
    expect(e!.status).toBe("transferred");
    expect(await ledgerBalanced()).toBe(true);
  });

  it("signed-in users, even admins, cannot move money directly", async () => {
    const admin = await makeUser(`fin-${Date.now()}@test.rota`, "admin");
    const r = await userDb(admin).rpc("claim_earnings_for_transfer", { p_operator: w.operatorId, p_period_end: "2026-12-31" });
    expect(r.error).not.toBeNull();
  });
});
