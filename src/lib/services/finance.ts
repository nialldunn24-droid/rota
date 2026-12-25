import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { must } from "@/lib/supabase/must";
import {
  earningsVsLedger, ledgerBalanceCheck, paymentsVsLedger, refundsCheck, transfersCheck,
  SETTLED_PAYMENT, type ReconCheck, type ReconEntry,
} from "@/lib/domain/reconcile";

type Db = SupabaseClient<Database>;

/** UK calendar month as [start, nextStart) ISO timestamps (Europe/London midnight). */
export function monthWindow(month: string): { start: string; end: string; label: string } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const local = (yy: number, mm: number) => {
    // Find the UTC instant of local midnight on the 1st in Europe/London.
    const guess = new Date(Date.UTC(yy, mm - 1, 1));
    const offset = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "numeric", hourCycle: "h23" }).format(guess));
    return new Date(guess.getTime() - offset * 3600_000).toISOString();
  };
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const label = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
  return { start: local(y, m), end: local(ny, nm), label };
}

export function isMonth(v: string | undefined): v is string {
  return !!v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
}

async function inChunks<T>(ids: string[], load: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) out.push(...(await load(ids.slice(i, i + 150))));
  return out;
}

const ENTRY_COLS = "account,amount_pence,entry_group,memo,payment_transaction_id,earning_id,transfer_id";

export interface FinanceSummary {
  label: string;
  totals: { payments: number; commission: number; operatorEarnings: number; refunds: number; failedDd: number; failedDdCount: number; paymentCount: number };
  operators: { id: string; name: string; earned: number; paid: number; pending: number; account: "connected" | "verify" | "none" }[];
  checks: ReconCheck[];
  recent: { kind: "transfer" | "refund"; id: string; ref: string; who: string; amount: number; date: string; status: string; reviewHref?: string }[];
  refundable: { id: string; ref: string; who: string; provider: "gocardless" | "stripe"; amount: number; refunded: number; date: string; jobId: string | null }[];
}

/**
 * Loads one month's finance view. Uses the caller's own client: admin and
 * finance staff can read these tables under RLS.
 */
export async function getFinanceSummary(db: Db, month: string): Promise<FinanceSummary> {
  const { start, end, label } = monthWindow(month);
  const [payments, failed, earnings, refunds, transfers, accounts, ops, pendingEarnings] = await Promise.all([
    must(db.from("payment_transactions").select("id,provider,provider_payment_id,amount_pence,status,customer_id,service_order_id,confirmed_at,charge_date")
      .in("status", [...SETTLED_PAYMENT]).gte("confirmed_at", start).lt("confirmed_at", end).order("confirmed_at", { ascending: false })),
    must(db.from("payment_transactions").select("id,amount_pence").eq("provider", "gocardless").eq("status", "failed").gte("updated_at", start).lt("updated_at", end)),
    must(db.from("operator_earnings").select("id,job_id,operator_id,operator_share_pence,platform_share_pence,status").gte("created_at", start).lt("created_at", end)),
    must(db.from("refunds").select("id,payment_transaction_id,job_id,amount_pence,status,operator_reversal_done,reason,created_at").gte("created_at", start).lt("created_at", end).order("created_at", { ascending: false })),
    must(db.from("marketplace_transfers").select("id,operator_id,amount_pence,status,stripe_transfer_id,period_end,created_at").gte("created_at", start).lt("created_at", end).order("created_at", { ascending: false })),
    must(db.from("operator_payout_accounts").select("operator_id,payouts_enabled,transfers_capability")),
    must(db.from("operator_profiles").select("user_id,display_name").order("display_name")),
    must(db.from("operator_earnings").select("operator_id,operator_share_pence").in("status", ["pending", "available", "transferring"])),
  ]);

  const customerIds = [...new Set(payments.map((p) => p.customer_id).filter((v): v is string => !!v))];
  const refundPaymentIds = [...new Set(refunds.map((r) => r.payment_transaction_id))];
  const [customers, refundPayments, payEntries, earnEntries, earnJobs, allRefundsOnPayments] = await Promise.all([
    inChunks(customerIds, (c) => must(db.from("profiles").select("id,full_name").in("id", c))),
    inChunks(refundPaymentIds, (c) => must(db.from("payment_transactions").select("id,customer_id,provider_payment_id").in("id", c))),
    inChunks(payments.map((p) => p.id), (c) => must(db.from("ledger_entries").select(ENTRY_COLS).eq("account", "customer_revenue").in("payment_transaction_id", c))),
    inChunks(earnings.map((e) => e.id), (c) => must(db.from("ledger_entries").select(ENTRY_COLS).eq("memo", "earning_accrued").in("earning_id", c))),
    inChunks(earnings.map((e) => e.job_id), (c) => must(db.from("jobs").select("id,service_date,property_id").in("id", c))),
    inChunks(payments.map((p) => p.id), (c) => must(db.from("refunds").select("payment_transaction_id,amount_pence,status").in("payment_transaction_id", c))),
  ]);
  const monthEntries = await must(db.from("ledger_entries").select(ENTRY_COLS).gte("created_at", start).lt("created_at", end).limit(20000));
  // A posting straddling the month boundary would look unbalanced; load whole groups.
  const groupIds = [...new Set(monthEntries.map((e) => e.entry_group))];
  const groupEntries = await inChunks(groupIds, (c) => must(db.from("ledger_entries").select(ENTRY_COLS).in("entry_group", c)));

  const extraCustomers = [...new Set(refundPayments.map((p) => p.customer_id).filter((v): v is string => !!v && !customerIds.includes(v)))];
  const moreCustomers = await inChunks(extraCustomers, (c) => must(db.from("profiles").select("id,full_name").in("id", c)));
  const nameOf = new Map([...customers, ...moreCustomers].map((c) => [c.id, c.full_name || "Customer"]));
  const shortName = (full: string) => { const p = full.trim().split(/\s+/); return p.length > 1 ? `${p[0]![0]}. ${p.at(-1)}` : full; };
  const opName = new Map(ops.map((o) => [o.user_id, o.display_name]));
  const jobDate = new Map(earnJobs.map((j) => [j.id, j.service_date]));

  const live = earnings.filter((e) => e.status !== "reversed");
  const totals = {
    payments: payments.reduce((s, p) => s + Number(p.amount_pence), 0),
    paymentCount: payments.length,
    commission: live.reduce((s, e) => s + Number(e.platform_share_pence), 0),
    operatorEarnings: live.reduce((s, e) => s + Number(e.operator_share_pence), 0),
    refunds: refunds.filter((r) => r.status === "succeeded").reduce((s, r) => s + Number(r.amount_pence), 0),
    failedDd: failed.reduce((s, p) => s + Number(p.amount_pence), 0),
    failedDdCount: failed.length,
  };

  const operators = ops.map((o) => {
    const acct = accounts.find((a) => a.operator_id === o.user_id);
    return {
      id: o.user_id, name: o.display_name,
      earned: live.filter((e) => e.operator_id === o.user_id).reduce((s, e) => s + Number(e.operator_share_pence), 0),
      paid: transfers.filter((t) => t.operator_id === o.user_id && (t.status === "created" || t.status === "paid")).reduce((s, t) => s + Number(t.amount_pence), 0),
      pending: pendingEarnings.filter((e) => e.operator_id === o.user_id).reduce((s, e) => s + Number(e.operator_share_pence), 0),
      account: (acct?.payouts_enabled && acct.transfers_capability === "active" ? "connected" : acct ? "verify" : "none") as "connected" | "verify" | "none",
    };
  }).filter((o) => o.earned || o.paid || o.pending);

  const payRef = (p: { provider_payment_id: string; customer_id: string | null }) => `${p.provider_payment_id} · ${shortName(nameOf.get(p.customer_id ?? "") ?? "Customer")}`;
  const reconPayments = payments.map((p) => ({ id: p.id, provider: p.provider as "gocardless" | "stripe", amount_pence: Number(p.amount_pence), status: p.status, ref: payRef(p) }));
  const entries = (rows: typeof payEntries): ReconEntry[] => rows.map((e) => ({ ...e, amount_pence: Number(e.amount_pence) }));
  const checks: ReconCheck[] = [
    paymentsVsLedger("gocardless", "GoCardless payments → ledger", reconPayments, entries(payEntries)),
    paymentsVsLedger("stripe", "Stripe card one-offs → ledger", reconPayments, entries(payEntries)),
    earningsVsLedger(earnings.map((e) => ({ id: e.id, operator_share_pence: Number(e.operator_share_pence), job_ref: `${opName.get(e.operator_id) ?? "Operator"} · job on ${jobDate.get(e.job_id) ?? "?"}` })), entries(earnEntries)),
    transfersCheck(transfers.map((t) => ({ id: t.id, status: t.status, amount_pence: Number(t.amount_pence), ref: `${t.stripe_transfer_id ?? t.id.slice(0, 8)} · ${opName.get(t.operator_id) ?? "Operator"}` }))),
    refundsCheck(refunds.filter((r) => r.status === "succeeded").map((r) => {
      const p = refundPayments.find((x) => x.id === r.payment_transaction_id);
      return { id: r.id, job_id: r.job_id, operator_reversal_done: r.operator_reversal_done, amount_pence: Number(r.amount_pence), ref: p ? payRef(p) : r.id.slice(0, 8) };
    })),
    ledgerBalanceCheck(entries(groupEntries)),
  ];

  const recent: FinanceSummary["recent"] = [
    ...transfers.slice(0, 15).map((t) => ({ kind: "transfer" as const, id: t.id, ref: t.stripe_transfer_id ?? `TR-${t.id.slice(0, 6)}`, who: opName.get(t.operator_id) ?? "Operator", amount: Number(t.amount_pence), date: t.created_at, status: t.status })),
    ...refunds.slice(0, 15).map((r) => {
      const p = refundPayments.find((x) => x.id === r.payment_transaction_id);
      const review = r.status === "succeeded" && r.job_id && !r.operator_reversal_done;
      return { kind: "refund" as const, id: r.id, ref: `RF-${r.id.slice(0, 6)}`, who: shortName(nameOf.get(p?.customer_id ?? "") ?? "Customer"), amount: -Number(r.amount_pence), date: r.created_at, status: review ? "review" : r.status, reviewHref: p?.customer_id ? `/admin/customers/${p.customer_id}` : undefined };
    }),
  ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15);

  // Payments that can still be refunded (part-refunded or not refunded).
  const jobForOrder = new Map<string, string>();
  const orderIds = payments.map((p) => p.service_order_id).filter((v): v is string => !!v);
  for (const j of await inChunks(orderIds, (c) => must(db.from("jobs").select("id,service_order_id").in("service_order_id", c)))) if (j.service_order_id) jobForOrder.set(j.service_order_id, j.id);
  const refundable = payments.map((p) => {
    const refunded = allRefundsOnPayments.filter((r) => r.payment_transaction_id === p.id && r.status !== "failed").reduce((s, r) => s + Number(r.amount_pence), 0);
    return { id: p.id, ref: p.provider_payment_id, who: nameOf.get(p.customer_id ?? "") ?? "Customer", provider: p.provider as "gocardless" | "stripe", amount: Number(p.amount_pence), refunded, date: p.charge_date ?? p.confirmed_at?.slice(0, 10) ?? "", jobId: p.service_order_id ? jobForOrder.get(p.service_order_id) ?? null : null };
  }).filter((p) => p.refunded < p.amount);

  return { label, totals, operators, checks, recent, refundable };
}

/** Rows for the month's CSV export: every money movement, one line each. */
export async function financeCsvRows(db: Db, month: string): Promise<unknown[][]> {
  const { start, end } = monthWindow(month);
  const [payments, earnings, refunds, transfers] = await Promise.all([
    must(db.from("payment_transactions").select("id,provider,provider_payment_id,amount_pence,status,customer_id,subscription_id,service_order_id,charge_date,confirmed_at,updated_at,failure_reason").gte("updated_at", start).lt("updated_at", end).order("updated_at")),
    must(db.from("operator_earnings").select("id,job_id,operator_id,gross_pence,commission_bps,operator_share_pence,platform_share_pence,status,created_at").gte("created_at", start).lt("created_at", end).order("created_at")),
    must(db.from("refunds").select("id,payment_transaction_id,job_id,provider_refund_id,amount_pence,reason,status,operator_reversal_done,created_at").gte("created_at", start).lt("created_at", end).order("created_at")),
    must(db.from("marketplace_transfers").select("id,operator_id,amount_pence,status,stripe_transfer_id,period_end,failure_reason,created_at").gte("created_at", start).lt("created_at", end).order("created_at")),
  ]);
  const rows: unknown[][] = [["type", "id", "provider_reference", "date", "party_id", "related_id", "amount_pence", "amount_gbp", "platform_share_pence", "operator_share_pence", "status", "note"]];
  const gbp = (p: number) => (p / 100).toFixed(2);
  for (const p of payments) rows.push(["customer_payment", p.id, p.provider_payment_id, p.confirmed_at ?? p.charge_date ?? p.updated_at, p.customer_id, p.subscription_id ?? p.service_order_id, p.amount_pence, gbp(Number(p.amount_pence)), "", "", p.status, `${p.provider}${p.failure_reason ? `: ${p.failure_reason}` : ""}`]);
  for (const e of earnings) rows.push(["operator_earning", e.id, "", e.created_at, e.operator_id, e.job_id, e.gross_pence, gbp(Number(e.gross_pence)), e.platform_share_pence, e.operator_share_pence, e.status, `commission ${e.commission_bps / 100}%`]);
  for (const r of refunds) rows.push(["refund", r.id, r.provider_refund_id, r.created_at, "", r.payment_transaction_id, -Number(r.amount_pence), gbp(-Number(r.amount_pence)), "", "", r.status, `${r.reason}${r.job_id && !r.operator_reversal_done ? " (operator reversal outstanding)" : ""}`]);
  for (const t of transfers) rows.push(["operator_transfer", t.id, t.stripe_transfer_id, t.created_at, t.operator_id, "", t.amount_pence, gbp(Number(t.amount_pence)), "", t.amount_pence, t.status, `period to ${t.period_end}${t.failure_reason ? `: ${t.failure_reason}` : ""}`]);
  return rows;
}
