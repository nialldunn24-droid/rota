"use server";
import { adminAct, pence, str } from "@/lib/admin/act";
import { assertRole } from "@/lib/auth/session";
import { lastSundayOnOrBefore, ukToday } from "@/lib/domain/dates";
import { isConfigured } from "@/lib/env";
import { liveGoCardlessApi } from "@/lib/payments/gocardless/live-api";
import { stripe } from "@/lib/payments/stripe/client";
import { liveTransferApi } from "@/lib/services/deps";
import { runPayouts } from "@/lib/services/payouts";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { must } from "@/lib/supabase/must";

const FINANCE = ["admin", "finance"] as const;
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Weekly operator payouts via Stripe Connect. Earnings are claimed atomically
 * per operator with a deterministic idempotency key (see runPayouts), so
 * pressing this twice cannot pay anyone twice.
 */
export async function runWeeklyPayouts(f: FormData) {
  const back = `/admin/payments${str(f, "month") ? `?month=${str(f, "month")}` : ""}`;
  await adminAct({ role: [...FINANCE], back, ok: "Payout run finished. New transfers are listed below.", revalidate: ["/admin/payments"] }, async () => {
    if (str(f, "confirm") !== "yes") return "Tick the box to confirm the payout run.";
    if (!isConfigured("stripeConnect")) return "Stripe Connect is not configured, so no transfers can be made. Add the Stripe keys first.";
    const actor = await assertRole([...FINANCE]);
    const periodEnd = lastSundayOnOrBefore(ukToday());
    const admin = createAdminClient();
    const results = await runPayouts(admin, liveTransferApi(), periodEnd);
    const created = results.filter((r) => r.status === "created");
    const failed = results.filter((r) => r.status === "failed");
    await must(admin.from("audit_logs").insert({
      actor_id: actor.id, action: "finance.payouts_run", entity_type: "payout_run", entity_id: periodEnd,
      after: JSON.parse(JSON.stringify(results)), reason: `Weekly payouts to ${periodEnd}`,
    }));
    const total = created.reduce((s, r) => s + (r.amountPence ?? 0), 0);
    const summary = `${created.length} transfer${created.length === 1 ? "" : "s"} (£${(total / 100).toFixed(2)})`;
    if (failed.length) return `Payout run for jobs to ${periodEnd}: ${summary} made, ${failed.length} failed: ${failed.map((r) => r.error).join("; ").slice(0, 300)}`;
    return null;
  });
}

/**
 * Asks the payment provider for a refund. Nothing is written to the ledger
 * here: the refund is recorded (and the operator's share reversed or clawed
 * back) when the provider's signed webhook confirms it, so the books only
 * ever show money that actually moved.
 */
export async function requestRefund(f: FormData) {
  const back = `/admin/payments${str(f, "month") ? `?month=${str(f, "month")}` : ""}`;
  await adminAct({ role: [...FINANCE], back, ok: "Refund requested. It will show here once the provider confirms it.", revalidate: ["/admin/payments"] }, async () => {
    const actor = await assertRole([...FINANCE]);
    const paymentId = str(f, "payment"), requestId = str(f, "request_id"), reason = str(f, "reason");
    const amount = pence(f, "amount");
    if (!UUID.test(paymentId) || !UUID.test(requestId)) return "That payment could not be found.";
    if (!Number.isInteger(amount) || amount <= 0) return "Enter a refund amount in pounds, like 12.00.";
    if (reason.length < 3) return "Give a reason for the refund.";
    const db = await createClient();
    const p = await must(db.from("payment_transactions").select("id,provider,provider_payment_id,amount_pence,status,service_order_id").eq("id", paymentId).maybeSingle());
    if (!p) return "That payment could not be found.";
    if (!["confirmed", "paid_out", "refunded"].includes(p.status)) return "Only payments that have been collected can be refunded.";
    const prior = await must(db.from("refunds").select("amount_pence,status").eq("payment_transaction_id", p.id));
    const already = prior.filter((r) => r.status !== "failed").reduce((s, r) => s + Number(r.amount_pence), 0);
    if (amount > Number(p.amount_pence) - already) return `You can refund at most £${((Number(p.amount_pence) - already) / 100).toFixed(2)} on this payment.`;
    const jobId = str(f, "job");
    const metadata: Record<string, string> = { reason: reason.slice(0, 200), requested_by: actor.id };
    if (UUID.test(jobId)) metadata.job_id = jobId;
    else if (p.service_order_id) {
      const job = await must(db.from("jobs").select("id").eq("service_order_id", p.service_order_id).maybeSingle());
      if (job) metadata.job_id = job.id;
    }
    const key = `rota-refund-${requestId}`;
    let providerRefundId: string;
    if (p.provider === "stripe") {
      if (!isConfigured("stripe")) return "Stripe is not configured.";
      const r = await stripe().refunds.create({ payment_intent: p.provider_payment_id, amount, metadata }, { idempotencyKey: key });
      providerRefundId = r.id;
    } else {
      if (!isConfigured("gocardless")) return "GoCardless is not configured.";
      // GoCardless refunds must be enabled on the account; errors are shown as-is.
      const r = await liveGoCardlessApi.createRefund({ paymentId: p.provider_payment_id, amountPence: amount, totalRefundedPence: already + amount, metadata }, key);
      providerRefundId = r.id;
    }
    await must(createAdminClient().from("audit_logs").insert({
      actor_id: actor.id, action: "finance.refund_requested", entity_type: "payment", entity_id: p.id,
      after: { provider: p.provider, provider_refund_id: providerRefundId, amount_pence: amount, job_id: metadata.job_id ?? null }, reason,
    }));
    return null;
  });
}

/** Asks GoCardless to collect a failed payment again. Its status here changes only when the webhook says so. */
export async function retryFailedPayment(f: FormData) {
  await adminAct({ role: [...FINANCE], back: "/admin/payments", ok: "Retry requested. The status changes when GoCardless confirms it.", revalidate: ["/admin/payments"] }, async () => {
    const actor = await assertRole([...FINANCE]), id = str(f, "payment");
    if (!UUID.test(id)) return "That payment could not be found.";
    const p = await must((await createClient()).from("payment_transactions").select("id,provider,provider_payment_id,status").eq("id", id).maybeSingle());
    if (!p || p.provider !== "gocardless" || p.status !== "failed") return "Only a failed Direct Debit can be retried.";
    if (!isConfigured("gocardless")) return "GoCardless is not configured.";
    await liveGoCardlessApi.retryPayment(p.provider_payment_id);
    await must(createAdminClient().from("audit_logs").insert({ actor_id: actor.id, action: "finance.payment_retried", entity_type: "payment", entity_id: p.id }));
    return null;
  });
}
