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
    case "charge_one_off": {
      const o = await must(db.from("service_orders").select("id,price_pence,property_id,customer_id,status,product_id").eq("id", String(p.service_order_id)).single());
      const sub = await must(db.from("subscriptions").select("id,gocardless_mandate_id").eq("property_id", o.property_id).neq("status", "cancelled").maybeSingle());
      if (!sub?.gocardless_mandate_id) throw new Error("No active Direct Debit mandate for this property");
      const prod = await must(db.from("service_products").select("name").eq("id", o.product_id).single());
      const pay = await needGc(deps).createPayment({ amountPence: o.price_pence, mandateId: sub.gocardless_mandate_id, description: `Rota: ${prod.name}`, metadata: { service_order_id: o.id } }, `one-off-${o.id}`);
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
