import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { must } from "@/lib/supabase/must";
import type { Database, Enums } from "@/types/database";
import { summariseAccount } from "./connect-summary";

type Db = SupabaseClient<Database>;


const PAYOUT_STATUS: Record<string, Enums<"payout_status">> = {
  "payout.created": "pending", "payout.updated": "in_transit", "payout.paid": "paid", "payout.failed": "failed", "payout.canceled": "canceled",
};

/** Processes one verified Stripe event (platform or Connect). Idempotent. */
export async function processStripeEvent(db: Db, ev: Stripe.Event): Promise<string> {
  switch (ev.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const s = ev.data.object;
      const orderId = s.metadata?.service_order_id;
      if (!orderId) return "ignored";
      if (s.payment_status !== "paid") return "awaiting_payment";
      const order = await must(db.from("service_orders").select("id,customer_id, service_products(name)").eq("id", orderId).single());
      if (typeof s.customer === "string") {
        await must(db.from("customer_profiles").update({ stripe_customer_id: s.customer }).eq("user_id", order.customer_id).is("stripe_customer_id", null));
      }
      await must(db.rpc("record_payment", {
        p_provider: "stripe", p_provider_id: String(s.payment_intent), p_status: "confirmed", p_amount: s.amount_total ?? 0,
        p_customer: order.customer_id, p_subscription: null, p_order: order.id,
        p_charge_date: new Date(ev.created * 1000).toISOString().slice(0, 10), p_failure_reason: null, p_description: (order.service_products as unknown as { name: string } | null)?.name ?? "One-off service",
      }));
      return "one_off_paid";
    }
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const orderId = ev.data.object.metadata?.service_order_id;
      if (orderId) await must(db.from("service_orders").update({ status: "cancelled", cancelled_at: new Date().toISOString() }).eq("id", orderId).eq("status", "awaiting_payment")
        // A marketplace booking holds its slot until pay_by; the customer can reopen checkout until then.
        .is("request_id", null));
      return "checkout_not_completed";
    }
    case "charge.refunded": {
      const ch = ev.data.object;
      const pt = await must(db.from("payment_transactions").select("id,service_order_id").eq("provider", "stripe").eq("provider_payment_id", String(ch.payment_intent)).maybeSingle());
      if (!pt) return "unknown_payment";
      const job = pt.service_order_id ? await must(db.from("jobs").select("id").eq("service_order_id", pt.service_order_id).maybeSingle()) : null;
      for (const r of ch.refunds?.data ?? []) {
        if (r.status !== "succeeded") continue;
        await must(db.rpc("record_refund", {
          p_payment: pt.id, p_job: r.metadata?.job_id || job?.id || null, p_amount: r.amount,
          p_reason: r.metadata?.reason || r.reason || "Stripe refund", p_provider_refund_id: r.id,
        }));
      }
      return "refund_recorded";
    }
    case "refund.created":
    case "refund.updated": {
      // Current Stripe API versions do not embed refunds in charge.refunded, so
      // the refund object itself is the source of truth.
      const r = ev.data.object;
      if (r.status !== "succeeded") return "refund_not_succeeded";
      const pt = await must(db.from("payment_transactions").select("id,service_order_id").eq("provider", "stripe").eq("provider_payment_id", String(r.payment_intent)).maybeSingle());
      if (!pt) return "unknown_payment";
      const job = pt.service_order_id ? await must(db.from("jobs").select("id").eq("service_order_id", pt.service_order_id).maybeSingle()) : null;
      await must(db.rpc("record_refund", {
        p_payment: pt.id, p_job: r.metadata?.job_id || job?.id || null, p_amount: r.amount,
        p_reason: r.metadata?.reason || r.reason || "Stripe refund", p_provider_refund_id: r.id,
      }));
      return "refund_recorded";
    }
    case "charge.dispute.created": {
      const d = ev.data.object;
      await must(db.from("payment_transactions").update({ status: "charged_back", failure_reason: `Dispute: ${d.reason}` }).eq("provider", "stripe").eq("provider_payment_id", String(d.payment_intent)));
      await must(db.from("audit_logs").insert({ action: "finance.dispute_opened", entity_type: "payment", entity_id: String(d.payment_intent), after: { reason: d.reason, amount: d.amount } }));
      return "dispute_recorded";
    }
    case "account.updated": {
      const a = ev.data.object;
      await must(db.from("operator_payout_accounts").update(summariseAccount(a)).eq("stripe_account_id", a.id));
      return "account_updated";
    }
    case "transfer.reversed": {
      const t = ev.data.object;
      await must(db.from("marketplace_transfers").update({ status: "reversed" }).eq("stripe_transfer_id", t.id));
      await must(db.from("audit_logs").insert({ action: "finance.transfer_reversed", entity_type: "transfer", entity_id: t.id, after: { amount_reversed: t.amount_reversed } }));
      return "transfer_reversed";
    }
    case "payout.created": case "payout.updated": case "payout.paid": case "payout.failed": case "payout.canceled": {
      if (!ev.account) return "ignored";
      const p = ev.data.object;
      const acct = await must(db.from("operator_payout_accounts").select("operator_id").eq("stripe_account_id", ev.account).maybeSingle());
      if (!acct) return "unknown_account";
      await must(db.from("operator_payouts").upsert({
        operator_id: acct.operator_id, stripe_payout_id: p.id, amount_pence: p.amount,
        status: PAYOUT_STATUS[ev.type]!, arrival_date: new Date(p.arrival_date * 1000).toISOString().slice(0, 10),
      }, { onConflict: "stripe_payout_id" }));
      return "payout_synced";
    }
    default:
      return "ignored";
  }
}
