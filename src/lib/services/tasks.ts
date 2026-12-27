import type { SupabaseClient } from "@supabase/supabase-js";
import { must } from "@/lib/supabase/must";
import type { Database } from "@/types/database";
import type { GoCardlessApi } from "@/lib/payments/gocardless/api";
import { ensureGcSubscription } from "@/lib/payments/gocardless/process";
import { sendNotification, type MessagingDeps, type NotificationTask } from "./notifications";

type Db = SupabaseClient<Database>;

export interface TaskDeps {
  messaging: MessagingDeps;
  gocardless: GoCardlessApi | null;   // null when GoCardless is not configured
  /** Card refunds through Stripe; null when Stripe is not configured. */
  refundCard?: ((i: { paymentIntent: string; amountPence: number; metadata: Record<string, string> }, idempotencyKey: string) => Promise<{ id: string }>) | null;
}


function needGc(deps: TaskDeps): GoCardlessApi {
  if (!deps.gocardless) throw new Error("GoCardless is not configured");
  return deps.gocardless;
}

/** Executes one background task. Handlers are idempotent. */
export async function runTask(db: Db, deps: TaskDeps, task: { id: string; task_type: string; payload: unknown; dedupe_key: string | null }): Promise<string> {
  const p = task.payload as Record<string, unknown>;
  switch (task.task_type) {
    case "send_notification": {
      const r = await sendNotification(db, deps.messaging, p as unknown as NotificationTask, task.dedupe_key ?? task.id);
      return `sent ${r.sent}`;
    }
    case "gocardless_create_subscription": {
      await ensureGcSubscription(db, needGc(deps), String(p.subscription_id));
      return "ok";
    }
    case "gocardless_update_amount": {
      const s = await must(db.from("subscriptions").select("gocardless_subscription_id,monthly_price_pence,status").eq("id", String(p.subscription_id)).single());
      if (!s.gocardless_subscription_id || s.status === "cancelled") return "no billing subscription";
      await needGc(deps).updateSubscriptionAmount(s.gocardless_subscription_id, s.monthly_price_pence);
      return "amount updated";
    }
    case "gocardless_cancel_subscription": {
      const s = await must(db.from("subscriptions").select("gocardless_subscription_id").eq("id", String(p.subscription_id)).single());
      if (!s.gocardless_subscription_id) return "no billing subscription";
      try {
        await needGc(deps).cancelSubscription(s.gocardless_subscription_id);
      } catch (e) {
        // Already cancelled at GoCardless is success.
        if (!/cancelled|finished|invalid_state/i.test(String(e))) throw e;
      }
      return "cancelled";
    }
    case "gocardless_pause_subscription":
    case "gocardless_resume_subscription": {
      const s = await must(db.from("subscriptions").select("gocardless_subscription_id,status").eq("id", String(p.subscription_id)).single());
      if (!s.gocardless_subscription_id) return "no billing subscription";
      // Follow the plan's current state, so a quick pause and resume can't leave billing the wrong way round.
      const pause = s.status === "paused";
      if (!pause && s.status !== "active" && s.status !== "past_due") return "nothing to change";
      try {
        await (pause ? needGc(deps).pauseSubscription(s.gocardless_subscription_id) : needGc(deps).resumeSubscription(s.gocardless_subscription_id));
      } catch (e) {
        if (!/already|not_paused|invalid_state/i.test(String(e))) throw e;
      }
      return pause ? "billing paused" : "billing resumed";
    }
    case "charge_visit": {
      const j = await must(db.from("jobs").select("id,status,customer_id,subscription_id,gross_value_pence,product_id,service_date").eq("id", String(p.job_id)).single());
      if (j.status !== "completed") return "visit not completed";
      const paid = await must(db.from("payment_transactions").select("id").eq("job_id", j.id).limit(1));
      if (paid.length) return "already charged";
      const mandate = await must(db.rpc("active_mandate", { p_customer: j.customer_id }));
      if (!mandate) throw new Error("No active Direct Debit mandate for this customer");
      const prod = await must(db.from("service_products").select("name").eq("id", j.product_id).single());
      const pay = await needGc(deps).createPayment({ amountPence: j.gross_value_pence, mandateId: String(mandate), description: `ROTA: ${prod.name}`, metadata: { job_id: j.id } }, `visit-${j.id}`);
      await must(db.rpc("record_payment", { p_provider: "gocardless", p_provider_id: pay.id, p_status: "pending", p_amount: j.gross_value_pence,
        p_customer: j.customer_id, p_subscription: j.subscription_id, p_order: null, p_charge_date: pay.chargeDate, p_failure_reason: null, p_description: prod.name, p_job: j.id }));
      return `payment ${pay.id}`;
    }
    case "refund_order": {
      const pt = await must(db.from("payment_transactions").select("id,provider,provider_payment_id,amount_pence").eq("service_order_id", String(p.service_order_id)).in("status", ["confirmed", "paid_out"]).maybeSingle());
      if (!pt) return "nothing to refund";
      const prior = await must(db.from("refunds").select("amount_pence,status").eq("payment_transaction_id", pt.id));
      const already = prior.filter((r) => r.status !== "failed").reduce((s, r) => s + Number(r.amount_pence), 0);
      const amount = Number(pt.amount_pence) - already;
      if (amount <= 0) return "already refunded";
      const metadata = { reason: "Booking cancelled" }, key = `refund-order-${String(p.service_order_id)}`;
      // Requested only. The refund is recorded when the provider's signed webhook confirms it.
      if (pt.provider === "stripe") {
        if (!deps.refundCard) throw new Error("Stripe is not configured");
        return `refund ${(await deps.refundCard({ paymentIntent: pt.provider_payment_id, amountPence: amount, metadata }, key)).id}`;
      }
      return `refund ${(await needGc(deps).createRefund({ paymentId: pt.provider_payment_id, amountPence: amount, totalRefundedPence: already + amount, metadata }, key)).id}`;
    }
    case "charge_one_off": {
      const o = await must(db.from("service_orders").select("id,price_pence,customer_id,status,product_id").eq("id", String(p.service_order_id)).single());
      const mandate = await must(db.rpc("active_mandate", { p_customer: o.customer_id }));
      if (!mandate) throw new Error("No active Direct Debit mandate for this customer");
      const prod = await must(db.from("service_products").select("name").eq("id", o.product_id).single());
      const pay = await needGc(deps).createPayment({ amountPence: o.price_pence, mandateId: String(mandate), description: `ROTA: ${prod.name}`, metadata: { service_order_id: o.id } }, `one-off-${o.id}`);
      await must(db.rpc("record_payment", { p_provider: "gocardless", p_provider_id: pay.id, p_status: "pending", p_amount: o.price_pence,
        p_customer: o.customer_id, p_subscription: null, p_order: o.id, p_charge_date: pay.chargeDate, p_failure_reason: null, p_description: prod.name }));
      return `payment ${pay.id}`;
    }
    default:
      throw new Error(`Unknown task type ${task.task_type}`);
  }
}

/** Claims and runs due tasks with exponential backoff on failure. */
export async function runDueTasks(db: Db, deps: TaskDeps, limit = 25) {
  const tasks = await must(db.rpc("claim_tasks", { p_limit: limit }));
  const results: { id: string; ok: boolean; message: string }[] = [];
  for (const t of tasks ?? []) {
    try {
      const message = await runTask(db, deps, t);
      await db.from("background_tasks").update({ status: "done", last_error: null }).eq("id", t.id);
      results.push({ id: t.id, ok: true, message });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const backoffMin = Math.min(2 ** t.attempts, 360);
      await db.from("background_tasks").update({ status: "failed", last_error: message.slice(0, 1000), run_at: new Date(Date.now() + backoffMin * 60000).toISOString() }).eq("id", t.id);
      results.push({ id: t.id, ok: false, message });
    }
  }
  return results;
}
