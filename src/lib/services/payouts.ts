import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

type Db = SupabaseClient<Database>;

export interface TransferApi {
  createTransfer(input: { amountPence: number; destination: string; idempotencyKey: string; transferGroup: string; metadata: Record<string, string> }): Promise<{ id: string }>;
}

export interface PayoutResult { operatorId: string; transferId?: string; amountPence?: number; status: "created" | "skipped" | "failed" | "nothing_due"; error?: string }

/**
 * Weekly operator payouts. Earnings are only paid once customer money behind
 * them has been confirmed (release_available_earnings), each operator's
 * earnings are claimed atomically into one transfer row with a deterministic
 * idempotency key, and the same key is sent to Stripe, so a re-run can never
 * pay twice.
 */
export async function runPayouts(db: Db, api: TransferApi, periodEnd: string): Promise<PayoutResult[]> {
  const rel = await db.rpc("release_available_earnings");
  if (rel.error) throw new Error(rel.error.message);
  const { data: accounts, error } = await db.from("operator_payout_accounts").select("operator_id,stripe_account_id,payouts_enabled,transfers_capability");
  if (error) throw new Error(error.message);
  const results: PayoutResult[] = [];
  for (const a of accounts ?? []) {
    if (!a.payouts_enabled || a.transfers_capability !== "active") {
      results.push({ operatorId: a.operator_id, status: "skipped", error: "Stripe account not ready for payouts" });
      continue;
    }
    const claim = await db.rpc("claim_earnings_for_transfer", { p_operator: a.operator_id, p_period_end: periodEnd });
    if (claim.error) { results.push({ operatorId: a.operator_id, status: "failed", error: claim.error.message }); continue; }
    const tr = claim.data;
    if (!tr || !tr.id) { results.push({ operatorId: a.operator_id, status: "nothing_due" }); continue; }
    if (tr.status === "created" || tr.status === "paid") { results.push({ operatorId: a.operator_id, transferId: tr.id, amountPence: tr.amount_pence, status: "created" }); continue; }
    try {
      const t = await api.createTransfer({
        amountPence: tr.amount_pence, destination: a.stripe_account_id, idempotencyKey: tr.idempotency_key,
        transferGroup: `payout_${periodEnd}`, metadata: { transfer_id: tr.id, operator_id: a.operator_id, period_end: periodEnd },
      });
      const fin = await db.rpc("finalize_transfer", { p_transfer: tr.id, p_stripe_transfer_id: t.id });
      if (fin.error) throw new Error(fin.error.message);
      results.push({ operatorId: a.operator_id, transferId: tr.id, amountPence: tr.amount_pence, status: "created" });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db.rpc("fail_transfer", { p_transfer: tr.id, p_reason: msg.slice(0, 500) });
      results.push({ operatorId: a.operator_id, transferId: tr.id, status: "failed", error: msg });
    }
  }
  return results;
}
