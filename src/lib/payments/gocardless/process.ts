import type { SupabaseClient } from "@supabase/supabase-js";
import { must } from "@/lib/supabase/must";
import type { Database, Enums } from "@/types/database";
import type { GoCardlessApi } from "./api";
import type { GcEvent } from "./webhook";
import { addDays } from "@/lib/domain/dates";

type Db = SupabaseClient<Database>;

const PAYMENT_STATUS: Record<string, Enums<"payment_status"> | undefined> = {
  created: "pending", customer_approval_granted: "pending", resubmission_requested: "pending",
  submitted: "submitted", confirmed: "confirmed", paid_out: "paid_out",
  failed: "failed", late_failure_settled: "failed", cancelled: "cancelled",
  charged_back: "charged_back", chargeback_settled: "charged_back",
};

/** Billing day: a few days after the first clean, capped at 28 (valid in every month). */
export function billingDayFor(anchorDate: string): number {
  const d = Number(addDays(anchorDate, 4).slice(8, 10));
  return Math.min(Math.max(d, 1), 28);
}


/**
 * Processes one verified GoCardless event. Every branch is idempotent: the
 * same event (or an event replayed out of order) never double-counts money or
 * double-activates a subscription.
 */
export async function processGoCardlessEvent(db: Db, api: GoCardlessApi, ev: GcEvent): Promise<string> {
  switch (ev.resource_type) {
    case "billing_requests":
      if (ev.action === "fulfilled") return handleBillingRequestFulfilled(db, api, ev);
      return "ignored";
    case "mandates":
      return handleMandate(db, ev);
    case "payments":
      return handlePayment(db, api, ev);
    case "refunds":
      return handleRefund(db, api, ev);
    case "subscriptions":
      if (ev.action === "cancelled" || ev.action === "finished") {
        const sub = await must(db.from("subscriptions").select("id,status").eq("gocardless_subscription_id", ev.links.subscription!).maybeSingle());
        if (sub && sub.status !== "cancelled") {
          await must(db.rpc("cancel_subscription", { p_sub: sub.id, p_reason: `GoCardless subscription ${ev.action}` }));
        }
        return sub ? "subscription_cancelled" : "unknown_subscription";
      }
      return "ignored";
    default:
      return "ignored";
  }
}

async function handleBillingRequestFulfilled(db: Db, api: GoCardlessApi, ev: GcEvent): Promise<string> {
  const br = await api.getBillingRequest(ev.links.billing_request!);
  const subscriptionId = br.metadata?.subscription_id;
  const mandateId = ev.links.mandate_request_mandate ?? br.links.mandate_request_mandate ?? br.mandate_request?.links?.mandate;
  if (!subscriptionId || !mandateId) throw new Error(`billing request ${br.id} missing subscription or mandate`);
  const sub = await must(db.from("subscriptions").select("*").eq("id", subscriptionId).single());
  if (br.links.customer) {
    await must(db.from("customer_profiles").update({ gocardless_customer_id: br.links.customer }).eq("user_id", sub.customer_id).is("gocardless_customer_id", null));
  }
  const active = await must(db.rpc("activate_subscription", { p_sub: subscriptionId, p_mandate_id: mandateId }));
  await ensureGcSubscription(db, api, active.id);
  return "subscription_activated";
}

/** Creates the monthly GoCardless subscription once (idempotency key per subscription). */
export async function ensureGcSubscription(db: Db, api: GoCardlessApi, subscriptionId: string): Promise<void> {
  const sub = await must(db.from("subscriptions").select("*").eq("id", subscriptionId).single());
  // Pay-per-visit plans have no monthly subscription: each completed visit is charged by charge_visit.
  if (sub.billing_mode === "per_visit") return;
  if (sub.gocardless_subscription_id || sub.status !== "active" || !sub.gocardless_mandate_id || !sub.anchor_date) return;
  const day = billingDayFor(sub.anchor_date);
  const created = await api.createSubscription({
    amountPence: sub.monthly_price_pence, mandateId: sub.gocardless_mandate_id, dayOfMonth: day,
    name: `Rota bin cleaning (${sub.bin_count} bin${sub.bin_count > 1 ? "s" : ""})`,
    metadata: { subscription_id: sub.id },
  }, `rota-sub-${sub.id}`);
  await must(db.from("subscriptions").update({ gocardless_subscription_id: created.id, billing_day_of_month: day }).eq("id", sub.id));
  await must(db.from("subscription_events").insert({ subscription_id: sub.id, event_type: "billing_started", payload: { gocardless_subscription_id: created.id, day_of_month: day } }));
}

async function handleMandate(db: Db, ev: GcEvent): Promise<string> {
  const mandate = ev.links.mandate!;
  if (!["cancelled", "failed", "expired", "blocked", "consumed"].includes(ev.action)) return "ignored";
  // One mandate can pay for several services, so every plan on it is affected.
  const affected = await must(db.rpc("deactivate_mandate", { p_mandate_id: mandate, p_event: ev.action, p_cause: ev.details?.cause ?? null }));
  return Number(affected) > 0 ? "subscription_past_due" : "no_active_subscription";
}

async function handlePayment(db: Db, api: GoCardlessApi, ev: GcEvent): Promise<string> {
  const status = PAYMENT_STATUS[ev.action];
  if (!status) return "ignored";
  const p = await api.getPayment(ev.links.payment!);
  let subscriptionId: string | null = null, orderId: string | null = null, jobId: string | null = null, customerId: string | null = null;
  if (p.links.subscription) {
    const s = await must(db.from("subscriptions").select("id,customer_id").eq("gocardless_subscription_id", p.links.subscription).maybeSingle());
    if (s) { subscriptionId = s.id; customerId = s.customer_id; }
  }
  if (!subscriptionId && p.metadata?.service_order_id) {
    const o = await must(db.from("service_orders").select("id,customer_id").eq("id", p.metadata.service_order_id).maybeSingle());
    if (o) { orderId = o.id; customerId = o.customer_id; }
  }
  if (!subscriptionId && !orderId && p.metadata?.job_id) {
    const j = await must(db.from("jobs").select("id,customer_id,subscription_id").eq("id", p.metadata.job_id).maybeSingle());
    if (j) { jobId = j.id; subscriptionId = j.subscription_id; customerId = j.customer_id; }
  }
  if (!subscriptionId && !orderId) throw new Error(`payment ${p.id} does not match a Rota subscription or order`);
  await must(db.rpc("record_payment", {
    p_provider: "gocardless", p_provider_id: p.id, p_status: status, p_amount: p.amount,
    p_customer: customerId, p_subscription: subscriptionId, p_order: orderId,
    p_charge_date: p.charge_date, p_failure_reason: status === "failed" ? (ev.details?.description ?? ev.details?.cause ?? null) : null,
    p_description: p.description ?? null, p_job: jobId,
  }));
  return `payment_${status}`;
}

/**
 * A GoCardless refund is recorded (and the operator's share reversed) once
 * GoCardless reports it paid. record_refund is idempotent on the refund id.
 */
async function handleRefund(db: Db, api: GoCardlessApi, ev: GcEvent): Promise<string> {
  if (ev.action !== "paid") return "ignored";
  const r = await api.getRefund(ev.links.refund!);
  const pt = await must(db.from("payment_transactions").select("id").eq("provider", "gocardless").eq("provider_payment_id", r.links.payment ?? "").maybeSingle());
  if (!pt) return "unknown_payment";
  await must(db.rpc("record_refund", {
    p_payment: pt.id, p_job: r.metadata?.job_id || null, p_amount: r.amount,
    p_reason: r.metadata?.reason || "GoCardless refund", p_provider_refund_id: r.id,
  }));
  return "refund_recorded";
}
