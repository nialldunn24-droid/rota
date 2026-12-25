/**
 * Finance reconciliation checks. Pure functions over rows already loaded from
 * the database, so the rules are unit-tested and the admin page only renders
 * the result. Every check compares an operational record with the
 * double-entry ledger that should mirror it.
 */
export type CheckStatus = "ok" | "warn" | "bad";
export interface ReconCheck { key: string; label: string; status: CheckStatus; summary: string; items: string[] }

export interface ReconPayment { id: string; provider: "gocardless" | "stripe"; amount_pence: number; status: string; ref: string }
export interface ReconEntry { account: string; amount_pence: number; entry_group: string; memo: string | null; payment_transaction_id: string | null; earning_id: string | null; transfer_id: string | null }
export interface ReconEarning { id: string; operator_share_pence: number; job_ref: string }
export interface ReconTransfer { id: string; status: string; amount_pence: number; ref: string }
export interface ReconRefund { id: string; job_id: string | null; operator_reversal_done: boolean; amount_pence: number; ref: string }

/** Payment statuses in which money has been received and must be in the ledger. */
export const SETTLED_PAYMENT = ["confirmed", "paid_out", "refunded"] as const;

const money = (p: number) => `£${(p / 100).toFixed(2)}`;

export function paymentsVsLedger(provider: "gocardless" | "stripe", label: string, payments: ReconPayment[], entries: ReconEntry[]): ReconCheck {
  const revenue = new Map<string, number>();
  for (const e of entries) {
    if (e.account !== "customer_revenue" || !e.payment_transaction_id) continue;
    revenue.set(e.payment_transaction_id, (revenue.get(e.payment_transaction_id) ?? 0) - e.amount_pence);
  }
  const items: string[] = [];
  const settled = payments.filter((p) => p.provider === provider && (SETTLED_PAYMENT as readonly string[]).includes(p.status));
  for (const p of settled) {
    const booked = revenue.get(p.id) ?? 0;
    if (booked !== p.amount_pence) items.push(`${p.ref}: ${money(p.amount_pence)} received, ${money(booked)} in ledger`);
  }
  return {
    key: `payments_${provider}`, label, status: items.length ? "bad" : "ok", items,
    summary: items.length ? `${items.length} mismatched` : settled.length ? `Matched (${settled.length})` : "Nothing to match",
  };
}

export function earningsVsLedger(earnings: ReconEarning[], entries: ReconEntry[]): ReconCheck {
  const accrued = new Map<string, number>();
  for (const e of entries) {
    if (e.account !== "operator_payable" || e.memo !== "earning_accrued" || !e.earning_id) continue;
    accrued.set(e.earning_id, (accrued.get(e.earning_id) ?? 0) - e.amount_pence);
  }
  const items = earnings
    .filter((e) => e.operator_share_pence > 0 && (accrued.get(e.id) ?? 0) !== e.operator_share_pence)
    .map((e) => `${e.job_ref}: earning ${money(e.operator_share_pence)}, ledger ${money(accrued.get(e.id) ?? 0)}`);
  return { key: "earnings", label: "Operator earnings → ledger", status: items.length ? "bad" : "ok", items,
    summary: items.length ? `${items.length} mismatched` : earnings.length ? `Matched (${earnings.length})` : "Nothing to match" };
}

export function transfersCheck(transfers: ReconTransfer[]): ReconCheck {
  const failed = transfers.filter((t) => t.status === "failed");
  const inFlight = transfers.filter((t) => t.status === "pending" || t.status === "created");
  const reversed = transfers.filter((t) => t.status === "reversed");
  const items = [
    ...failed.map((t) => `${t.ref}: ${money(t.amount_pence)} failed. The earnings were released for the next run.`),
    ...reversed.map((t) => `${t.ref}: ${money(t.amount_pence)} reversed in Stripe. Check with the operator.`),
  ];
  const status: CheckStatus = failed.length || reversed.length ? "warn" : "ok";
  const parts = [inFlight.length ? `${inFlight.length} in transit` : "", failed.length ? `${failed.length} failed` : "", reversed.length ? `${reversed.length} reversed` : ""].filter(Boolean);
  return { key: "transfers", label: "Stripe Connect transfers", status, items, summary: parts.join(", ") || (transfers.length ? "All paid" : "No transfers") };
}

export function refundsCheck(refunds: ReconRefund[]): ReconCheck {
  const open = refunds.filter((r) => r.job_id && !r.operator_reversal_done);
  return {
    key: "refunds", label: "Refunds vs operator reversals", status: open.length ? "warn" : "ok",
    items: open.map((r) => `${r.ref}: ${money(r.amount_pence)} refund not yet reversed from the operator's earnings.`),
    summary: open.length ? `${open.length} to review` : "✓ Matched",
  };
}

/** Every ledger entry group must sum to zero (double entry). */
export function ledgerBalanceCheck(entries: ReconEntry[]): ReconCheck {
  const sums = new Map<string, { sum: number; group: string }>();
  for (const e of entries) {
    const s = sums.get(e.entry_group) ?? { sum: 0, group: e.memo ?? "posting" };
    s.sum += e.amount_pence; sums.set(e.entry_group, s);
  }
  const items = [...sums.entries()].filter(([, s]) => s.sum !== 0).map(([id, s]) => `${s.group} ${id.slice(0, 8)} is out by ${money(s.sum)}`);
  return { key: "ledger", label: "Ledger balances (double entry)", status: items.length ? "bad" : "ok", items,
    summary: items.length ? `${items.length} unbalanced` : `Balanced (${sums.size} postings)` };
}

/** Escapes one CSV field (RFC 4180) and neutralises spreadsheet formula injection. */
export function csvField(v: unknown): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const csvRow = (cells: unknown[]) => cells.map(csvField).join(",");
